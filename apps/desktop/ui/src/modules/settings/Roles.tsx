import { useCallback, useContext, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  Button,
  ConfirmDialog,
  Dialog,
  ErrorBanner,
  HeadButton,
  HeadIcon,
  AreaTabs,
  ManyList,
  PickList,
  plural,
  Select,
  Skeleton,
  TextField,
  Toast,
  useLeaveGuard,
  type ConfirmBy,
  type RoleArea,
  SettingsScreen,
  EmptyState,
  Segmented,
  SettingHead,
  SettingLine,
  SettingsColumns,
  SettingsDock,
  SettingsEntry,
  SettingsGroup,
  SettingsName,
  SettingsPages,
  formatPercentBp,
} from "@retail/ui-kit";
import { api, RequestError, type NotifyScope, type RoleDetail, type RoleSummary } from "../../api/client";
import { useLink } from "../../api/link";
import { ActionConfirm, useViewer } from "../../app/security";
import { cleanRoleName, roleNameError } from "./roleName";
import { HOME_BLOCKS } from "./HomeBlocks";
import { SettingsTabs } from "./tabs";
import { tr, trForms } from "../../i18n";

/** Разделы прав в порядке меню (ТЗ 8.1). */
const MENU: string[] = [
  tr("kit.till"),
  tr("kit.home"),
  tr("common.sales"),
  tr("kit.stock"),
  tr("common.partners"),
  tr("common.money"),
  tr("settings.analytics"),
  tr("kit.staff"),
  tr("settings.assistant"),
  tr("settings.settings"),
];

/**
 * Подзаголовки прав внутри раздела — как в макете Roles (решение заказчика к b1.2 п. 46: набор прав по ТЗ, вид — по
 * макету). Право без подзаголовка — в карточке с названием раздела.
 */
const PARTS: Record<string, [string, string[]][]> = {
  pos: [
    [tr("common.sale"), ["pos.sell", "pos.line.remove", "pos.customer.find", "pos.sell.no_stock", "pos.return"]],
    [tr("settings.discounts"), ["pos.discount.manual", "pos.discount.birthday"]],
    [tr("settings.till_and_shift"), ["pos.shift.open_close", "pos.shift.staff_end", "pos.cash_in_out", "pos.cash_out"]],
  ],
  sales: [
    [tr("settings.checks_and_orders"), ["sales.receipts.view", "sales.orders.manage"]],
    [tr("sales.promos"), ["sales.promos.manage"]],
  ],
  partners: [
    [tr("common.customers"), ["sales.customers.view", "sales.customers.edit", "sales.customers.delete", "sales.customers.edit_birthdate"]],
    [tr("common.suppliers"), ["stock.suppliers.manage"]],
  ],
  stock: [
    [tr("common.goods"), ["stock.products.view", "stock.products.view_cost", "stock.products.edit", "stock.labels.print", "stock.places.manage"]],
    [
      tr("kit.operations"),
      ["stock.receipt.draft", "stock.receipt.post", "stock.writeoff.draft", "stock.writeoff.post", "stock.revalue.draft", "stock.revalue.post", "stock.inventory.count", "stock.inventory.post", "stock.unpost"],
    ],
  ],
  staff: [
    [tr("settings.employees"), ["staff.view", "staff.edit", "staff.badges", "staff.access.close", "staff.personal.view", "staff.history.all"]],
    [tr("settings.timesheet_and_pay"), ["staff.timesheet.view", "staff.payroll.pay"]],
  ],
};

/** Разделы программы — теми же группами, что и в уведомлениях (ADR-0086 п. 8), и «Контрагенты» (ADR-0143); незнакомый раздел — в «Системе». */
const AREA_OF: Record<string, RoleArea> = { pos: "sales", sales: "sales", stock: "stock", partners: "partners", money: "staff", analytics: "staff", staff: "staff", self: "staff" };
const areaOf = (items: RoleDetail["permissions"]): RoleArea => AREA_OF[sectionCode(items)] ?? "system";

/** Право с большой буквы — как в макете. */
export function capital(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Раздел прав по коду: «stock.receipt.post» — «stock»; название раздела приходит на языке программы. */
function sectionCode(items: RoleDetail["permissions"]): string {
  const code = items[0]?.code ?? "";
  // Права «Контрагентов» сохранили прежние коды (ADR-0143).
  return code.startsWith("sales.customers.") || code === "stock.suppliers.manage" ? "partners" : code.split(".")[0];
}

/** Подзаголовки раздела: права по `PARTS`, остальные — карточкой с названием раздела. */
export function partsOf(items: RoleDetail["permissions"]): { title: string; items: RoleDetail["permissions"] }[] {
  const plan = PARTS[sectionCode(items)] ?? [];
  const used = new Set(plan.flatMap(([, codes]) => codes));
  const parts = plan.map(([title, codes]) => ({ title, items: items.filter((p) => codes.includes(p.code)) })).filter((p) => p.items.length > 0);
  const rest = items.filter((p) => !used.has(p.code));
  if (rest.length) parts.push({ title: rest[0].section, items: rest });
  return parts;
}

/** Разделы прав в порядке матрицы 5.2 (он же порядок меню). */
export function sectionsOf(perms: RoleDetail["permissions"], on: Set<string>) {
  const out: { title: string; items: RoleDetail["permissions"]; count: number }[] = [];
  for (const p of perms) {
    let s = out.find((x) => x.title === p.section);
    if (!s) {
      s = { title: p.section, items: [], count: 0 };
      out.push(s);
    }
    s.items.push(p);
    if (on.has(p.code)) s.count += 1;
  }
  return out;
}

/**
 * Отметить или снять право вместе со связанными (ADR-0081): право, без которого это не действует, отмечается само, а
 * вместе с нужным снимаются и те, что без него не действуют.
 */
export function toggleRight(perms: RoleDetail["permissions"], on: Set<string>, code: string): Set<string> {
  const n = new Set(on);
  if (n.has(code)) {
    n.delete(code);
    perms.filter((p) => p.requires === code).forEach((p) => n.delete(p.code));
  } else {
    n.add(code);
    const need = perms.find((p) => p.code === code)?.requires;
    if (need) n.add(need);
  }
  return n;
}

type Mode = "allow" | "ask" | "deny";
const MODES: readonly (readonly [Mode, string])[] = [
  ["allow", tr("settings.right_on")],
  ["ask", tr("settings.right_ask")],
  ["deny", tr("settings.right_off")],
];
/** Выданные права, у которых код включён, пока его не выключили: меняют деньги, остатки, цены или доступ. */
const PIN_FIRST = [
  "pos.return",
  "pos.cash_in_out",
  "pos.cash_out",
  "pos.sell.no_stock",
  "sales.promos.manage",
  "sales.customers.delete",
  "sales.customers.edit_birthdate",
  "stock.writeoff.post",
  "stock.inventory.post",
  "stock.revalue.post",
  "stock.unpost",
  "money.month.close",
  "staff.badges",
  "staff.access.close",
  "staff.payroll.pay",
  "settings.roles",
  "settings.devices",
  "settings.backup.restore",
];

/** С какого размера ручной скидки спрашивать PIN-код — на выбор. */
const FREE_SIZES = [0, 300, 500, 1000, 1500, 2000, 3000, 5000];

/** «Создать роль» поверх несохранённых прав — тот же вопрос, что и переход к другой роли. */
const NEW_ROLE = "new";
/** Право, у которого выбирают роли: уведомления каких ролей можно менять (ADR-0103). */
const NOTIFY_RIGHT = "settings.notify";
const sameScope = (a: NotifyScope, b: NotifyScope) => a.all === b.all && (a.all || [...a.roles].sort().join() === [...b.roles].sort().join());

type Right = RoleDetail["permissions"][number];

/** Область «все» можно выдать: она есть у вошедшего или уже была у роли (ADR-0081, вопрос 230). */
export function mayAll(p: Right): boolean {
  return (p.yours ?? "all") === "all" || (p.granted && p.scope !== "own");
}

/** Право, которое вошедший выдать не может: у него нет ни его, ни права, без которого оно не действует. */
export function beyondYours(perms: Right[], p: Right): boolean {
  if (p.yours === "none" && !p.granted) return true;
  const need = p.requires && perms.find((x) => x.code === p.requires);
  return !!need && !p.granted && !mayAll(need);
}

/** Подтверждения роли (ADR-0119): у каких прав код, что запрещено и с разрешением, спрашивать ли на личных устройствах. */
export interface RoleConfirms {
  pins: Set<string>;
  denied: Set<string>;
  personal: boolean;
  /** Ручная скидка до этого размера — без кода, сотые доли процента (ADR-0142). */
  free: number;
}

export const confirmsOf = (d: Pick<RoleDetail, "permissions" | "confirm_personal" | "discount_free_bp">): RoleConfirms => ({
  pins: new Set(d.permissions.filter((p) => p.require_pin && p.confirmable).map((p) => p.code)),
  denied: new Set(d.permissions.filter((p) => p.denied).map((p) => p.code)),
  personal: d.confirm_personal,
  free: d.discount_free_bp ?? 0,
});

/** Код у права есть, пока само право разрешено; у ручной скидки право — в карточке сотрудника. */
const hasPin = (p: Right, on: Set<string>) => Boolean(p.confirmable && (p.by_employee || on.has(p.code)));

/** Что изменится при сохранении: добавлено, снято, область, код — с названиями прав (замечание 571). */
export function rightChanges(perms: Right[], on: Set<string>, own: Set<string>, c?: RoleConfirms, was?: number): [string, string[]][] {
  const names = (f: (p: Right) => boolean) => perms.filter(f).map((p) => p.title);
  const kept = (p: Right) => p.granted && on.has(p.code) && p.scoped;
  const list: [string, string[]][] = [
    [tr("settings.rights_added"), names((p) => !p.granted && on.has(p.code))],
    [tr("settings.rights_removed"), names((p) => p.granted && !on.has(p.code))],
    [tr("settings.rights_own"), names((p) => kept(p) && p.scope !== "own" && own.has(p.code))],
    [tr("settings.rights_all"), names((p) => kept(p) && p.scope === "own" && !own.has(p.code))],
    ...(c
      ? ([
          [tr("settings.rights_denied"), names((p) => Boolean(p.askable) && !p.denied && c.denied.has(p.code) && !on.has(p.code))],
          [tr("settings.rights_asked"), names((p) => Boolean(p.denied) && !c.denied.has(p.code) && !on.has(p.code))],
          [tr("settings.pin_added"), names((p) => hasPin(p, on) && !p.require_pin && c.pins.has(p.code))],
          [tr("settings.pin_removed"), names((p) => hasPin(p, on) && p.require_pin && !c.pins.has(p.code))],
          [tr("settings.discount_size"), names((p) => Boolean(p.by_employee) && c.pins.has(p.code) && c.free !== (was ?? c.free))],
        ] as [string, string[]][])
      : []),
  ];
  return list.filter(([, l]) => l.length > 0);
}

/** С этими правами в программе не открывается ни один раздел (замечание 573). Прежний сервер этого не сообщает. */
export const opensNothing = (perms: Right[], on: Set<string>): boolean => perms.some((p) => p.opens !== undefined) && !perms.some((p) => p.opens && on.has(p.code));

/**
 * Настройки › Роли и права (ТЗ 5.1, 9.9; ADR-0035, 0081, 0086): роль — списком со счётом прав, разделы программы —
 * группами, права — переключателями в карточках; у прав с областью — «только свои / всех
 * сотрудников». Изменили — внизу «Отменить · Сохранить роль» (с PIN-кодом): права сразу действуют у всех с этой ролью.
 * Права проверяет сервер при каждом запросе.
 */
export function RolesPage({ session, onLock, owner, canCompany = false }: { session: string; onLock: (reason: string | null) => void; owner: boolean; canCompany?: boolean }) {
  const pages = useContext(SettingsPages);
  const [roles, setRoles] = useState<RoleSummary[] | null>(null);
  const [roleId, setRoleId] = useState<string | null>(null);
  const [detail, setDetail] = useState<RoleDetail | null>(null);
  const [name, setName] = useState("");
  const [on, setOn] = useState<Set<string>>(new Set());
  /** Права с областью «свои» (замечание 31 к b1.6). */
  const [own, setOwn] = useState<Set<string>>(new Set());
  const [confirms, setConfirms] = useState<RoleConfirms>({ pins: new Set(), denied: new Set(), personal: false, free: 0 });
  const [blocks, setBlocks] = useState<Set<string>>(new Set());
  const [notify, setNotify] = useState<NotifyScope>({ all: true, roles: [] });
  /** Открытая группа разделов, не сбрасывается при смене роли. */
  const [tab, setTab] = useState<RoleArea>("sales");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const link = useLink();
  const viewer = useViewer();
  const [toast, setToast] = useState<string | null>(null);

  const fail = useCallback(
    (e: unknown, text: string) => {
      if (e instanceof RequestError && e.status === 401) onLock(null);
      // Нет связи — общая плашка каркаса, без второй красной (замечания 193, 195).
      else if (e instanceof RequestError && e.offline) return;
      else setError(e instanceof RequestError ? e.message : text);
    },
    [onLock],
  );

  const loadRoles = useCallback(async () => {
    try {
      const list = await api.roles(session);
      setRoles(list);
      setRoleId((id) => id ?? list[0]?.role_id ?? null);
    } catch (e) {
      fail(e, tr("settings.roles_load_failed"));
    }
  }, [session, fail]);

  useEffect(() => {
    void loadRoles();
  }, [loadRoles]);

  const show = useCallback((d: RoleDetail) => {
    setDetail(d);
    setName(d.name);
    setOn(new Set(d.permissions.filter((p) => p.granted).map((p) => p.code)));
    setOwn(new Set(d.permissions.filter((p) => p.granted && p.scoped && p.scope === "own").map((p) => p.code)));
    setConfirms(confirmsOf(d));
    setBlocks(new Set(d.home_blocks));
    setNotify(d.notify);
  }, []);

  // Роль открыта своим адресом.
  const linked = pages?.item ?? null;
  useEffect(() => {
    if (linked) setRoleId(linked);
  }, [linked]);

  useEffect(() => {
    if (!roleId) return;
    let live = true;
    setDetail(null);
    setError(null);
    void api
      .role(session, roleId)
      .then((d) => live && show(d))
      .catch((e: unknown) => live && fail(e, tr("settings.role_load_failed")));
    return () => {
      live = false;
    };
  }, [session, roleId, show, fail]);

  // Разделы — в порядке меню (§9.9; замечание 32 к b1.6): Касса, Главная, Продажи…
  const sections = useMemo(() => {
    const rank = (t: string) => (MENU.indexOf(t) < 0 ? 99 : MENU.indexOf(t));
    return detail ? sectionsOf(detail.permissions, on).sort((a, b) => rank(a.title) - rank(b.title)) : [];
  }, [detail, on]);
  // Карточку открыли её адресом (после блокировки): группа — та, где она есть.
  const card = pages?.open ?? null;
  const cardIn = card === null ? undefined : sections.find((x) => partsOf(x.items).some((pt) => pt.title === card));
  const cardArea = cardIn && areaOf(cardIn.items);
  useEffect(() => {
    if (cardArea) setTab(cardArea);
    else if (card === tr("settings.home_blocks")) setTab("system");
  }, [card, cardArea]);
  const rightsEditable = detail?.editable ?? false;
  const dirty =
    detail !== null &&
    (name.trim() !== detail.name ||
      detail.permissions.some((p) => p.granted !== on.has(p.code) || (p.scoped && p.granted && (p.scope === "own") !== own.has(p.code))) ||
      detail.permissions.some((p) => (hasPin(p, on) && p.require_pin !== confirms.pins.has(p.code)) || (Boolean(p.denied) !== confirms.denied.has(p.code) && !on.has(p.code))) ||
      detail.confirm_personal !== confirms.personal ||
      (detail.discount_free_bp ?? 0) !== confirms.free ||
      detail.home_blocks.length !== blocks.size ||
      detail.home_blocks.some((b) => !blocks.has(b)) ||
      (on.has(NOTIFY_RIGHT) && !sameScope(detail.notify, notify)));
  // Уход на другую вкладку настроек или в другой раздел — вопрос о несохранённом (замечание 6 к b1.4).
  useLeaveGuard(dirty);

  const toggle = (code: string) => {
    if (!detail) return;
    const n = toggleRight(detail.permissions, on, code);
    setOn(n);
    // Новое право кассы и склада — сразу с кодом, как у владельца; дальше решают сами.
    if (n.has(code) && PIN_FIRST.includes(code)) switchPin(code, true);
    // Нужному праву нужна область «все»: выплата зарплаты — по чужому табелю.
    const need = detail.permissions.find((p) => p.code === code)?.requires;
    if (need && n.has(code)) setScope(need, "all");
    // Есть только на свои записи — и выдаётся только на свои.
    const right = detail.permissions.find((p) => p.code === code);
    if (right && n.has(code) && !mayAll(right)) setScope(code, "own");
    // Выдаёт не больше, чем доверено самому (ADR-0081).
    if (code === NOTIFY_RIGHT && n.has(code) && !right?.granted) setNotify(detail.notify_yours);
    // «Прибыль и маржа» на Главной и право её видеть — одно и то же.
    if (code === "home.profit" || !n.has("home.profit")) showProfit(n.has("home.profit"));
  };
  const switchPin = (code: string, yes: boolean) =>
    setConfirms((c) => {
      const pins = new Set(c.pins);
      if (yes) pins.add(code);
      else pins.delete(code);
      return { ...c, pins };
    });
  /** Действие кассы: разрешено, с разрешением другого или запрещено. */
  const setMode = (code: string, mode: Mode) => {
    if ((mode === "allow") !== on.has(code)) toggle(code);
    setConfirms((c) => {
      const denied = new Set(c.denied);
      if (mode === "deny") denied.add(code);
      else denied.delete(code);
      return { ...c, denied };
    });
  };
  const showProfit = (yes: boolean) =>
    setBlocks((b) => {
      if (b.has("profit") === yes) return b;
      const n = new Set(b);
      if (yes) n.add("profit");
      else n.delete("profit");
      return n;
    });
  /** «Свои» нельзя, пока отмечено право, которому нужны «все». */
  const needsAll = (code: string) => detail?.permissions.some((p) => p.requires === code && on.has(p.code)) ?? false;
  const setScope = (code: string, scope: "own" | "all") =>
    setOwn((s) => {
      const n = new Set(s);
      if (scope === "own") n.add(code);
      else n.delete(code);
      return n;
    });
  const locked = (p: Right) => detail !== null && beyondYours(detail.permissions, p);
  const save = async (by: ConfirmBy) => {
    if (!detail) return;
    const d = await api.saveRole(session, detail.role_id, {
      name: name.trim(),
      permissions: [...on],
      home_blocks: HOME_BLOCKS.map(([k]) => k).filter((k) => blocks.has(k)),
      confirmation: by,
      own: [...own].filter((c) => on.has(c)),
      notify: on.has(NOTIFY_RIGHT) ? notify : null,
      pins: detail.permissions.filter((p) => hasPin(p, on) && confirms.pins.has(p.code)).map((p) => p.code),
      denied: [...confirms.denied].filter((c) => !on.has(c)),
      confirm_personal: confirms.personal,
      discount_free_bp: confirms.free,
    });
    show(d);
    setSaving(false);
    setToast(tr("settings.role_saved", { d: d.name }));
    void loadRoles();
  };

  const toggleBlock = (k: string) =>
    setBlocks((b) => {
      const n = new Set(b);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  const [deleting, setDeleting] = useState(false);
  // Галочки изменены — переход к другой роли с вопросом (замечание 9 к b1.3).
  const [leaveTo, setLeaveTo] = useState<string | null>(null);

  const remove = async (by: ConfirmBy) => {
    if (!detail) return;
    await api.deleteRole(session, detail.role_id, by);
    setDeleting(false);
    setToast(tr("settings.role_deleted", { detail: detail.name }));
    setRoleId(null);
    setDetail(null);
    pages?.onItem(null);
    await loadRoles();
  };

  // У владельца нет блока продавца «Мои продажи и план» (ТЗ §5.3): строка без переключателя (замечание 179).
  const ownerRole = detail?.code === "owner";
  const inArea = sections.filter((x) => areaOf(x.items) === tab);
  const items = inArea.flatMap((x) => x.items).filter((p) => !p.by_employee);
  const full = items.every((p) => on.has(p.code) || locked(p));
  /** Вся группа: выдать всё, что можно выдать, или снять всё. */
  const setAll = () => {
    const n = new Set(on);
    items.forEach((p) => {
      if (full) n.delete(p.code);
      else if (!locked(p)) n.add(p.code);
    });
    setOn(n);
    if (!full) {
      items.forEach((p) => !on.has(p.code) && !mayAll(p) && setScope(p.code, "own"));
      items.forEach((p) => p.requires && !locked(p) && setScope(p.requires, "all"));
      items.forEach((p) => !on.has(p.code) && PIN_FIRST.includes(p.code) && switchPin(p.code, true));
    }
    if (items.some((p) => p.code === "home.profit")) showProfit(n.has("home.profit"));
  };
  const yours = detail?.notify_yours ?? notify;
  const notifyText = notify.all ? tr("settings.notify_all_roles") : (roles ?? []).filter((r) => notify.roles.includes(r.role_id)).map((r) => r.name).join(", ") || tr("settings.notify_no_roles");
  const pickNotify = (key: string) =>
    setNotify((s) => {
      if (key === "all") return s.all ? { all: false, roles: [] } : { all: true, roles: [] };
      const now = s.all ? (roles ?? []).map((r) => r.role_id) : s.roles;
      return { all: false, roles: now.includes(key) ? now.filter((r) => r !== key) : [...now, key] };
    });
  /** Для каких ролей менять уведомления: тот же список, что «Кому» в «Уведомлениях». */
  const notifyRoles = (
    <div className="uk-nset-field">
      <span className="uk-nset-field__label">{tr("settings.notify_for_roles")}</span>
      <ManyList
        label={tr("settings.notify_for_roles")}
        text={notifyText}
        disabled={!rightsEditable}
        options={[
          { key: "all", label: tr("settings.notify_all_roles"), on: notify.all, why: yours.all ? undefined : tr("settings.right_not_yours").toLowerCase() },
          ...(roles ?? []).map((r) => ({
            key: r.role_id,
            label: r.name,
            group: tr("settings.roles"),
            on: notify.all || notify.roles.includes(r.role_id),
            why: yours.all || (!notify.all && yours.roles.includes(r.role_id)) ? undefined : tr("settings.right_not_yours").toLowerCase(),
          })),
        ]}
        onPick={pickNotify}
      />
    </div>
  );
  const pinOf = (p: Right) =>
    hasPin(p, on) ? { label: tr("settings.pin_for", { right: capital(p.title) }), on: confirms.pins.has(p.code), onSwitch: () => switchPin(p.code, !confirms.pins.has(p.code)) } : null;
  /** Ручная скидка — право сотрудника, а не роли (ADR-0055); ищут её здесь (замечание 577). У роли — код и с какого размера. */
  const freeText = (bp: number) => (bp > 0 ? tr("settings.discount_pin_above", { size: formatPercentBp(bp) }) : tr("settings.discount_pin_any"));
  const byEmployee = (p: Right) => {
    const pin = confirms.pins.has(p.code);
    const where = tr("settings.manual_discount_where");
    const sizes = [...new Set([...FREE_SIZES, confirms.free])].sort((a, b) => a - b);
    return (
      <SettingLine
        key={p.code}
        name={capital(p.title)}
        pin={pinOf(p)}
        summary={
          <>
            {tr("kit.pin")}: {pin ? freeText(confirms.free) : tr("settings.discount_pin_off")}
            <br />
            {where}
          </>
        }
      >
        {pin && (
          <div className="uk-nset-field">
            <span className="uk-nset-field__label">{tr("settings.discount_pin_when")}</span>
            <PickList label={tr("settings.discount_pin_when")} value={String(confirms.free)} options={sizes.map((v): [string, string] => [String(v), capital(freeText(v))])} onChange={(v) => setConfirms((c) => ({ ...c, free: Number(v) }))} />
          </div>
        )}
        {viewer?.permissions.includes("staff.view") && (
          <a className="uk-set-link" href="#/staff/employees">
            {tr("settings.discount_limits")}
          </a>
        )}
      </SettingLine>
    );
  };
  const right = (p: Right, pins: boolean) => {
    if (p.by_employee) return byEmployee(p);
    const yes = on.has(p.code);
    const mode: Mode = yes ? "allow" : confirms.denied.has(p.code) ? "deny" : "ask";
    const scope = own.has(p.code) ? "own" : "all";
    const summary = !yes
      ? locked(p)
        ? tr("settings.right_not_yours")
        : p.askable && mode === "ask"
          ? tr("settings.right_ask")
          : p.code === "pos.shift.staff_end" && on.has("pos.sell")
            ? tr("settings.right_by_other")
            : tr("settings.right_off")
      : [tr("settings.right_on"), p.scoped && (scope === "own" ? tr("settings.own") : tr("settings.all_word")), p.code === NOTIFY_RIGHT && notifyText.toLowerCase()].filter(Boolean).join(" · ");
    return (
      <SettingLine key={p.code} name={capital(p.title)} summary={summary} on={yes} disabled={!rightsEditable || (locked(p) && !yes)} pin={pins ? pinOf(p) : undefined} onSwitch={() => (p.askable ? setMode(p.code, yes ? "ask" : "allow") : toggle(p.code))}>
        {p.askable && rightsEditable && (
          <Segmented
            label={tr("settings.right_mode", { right: capital(p.title) })}
            value={mode}
            options={MODES}
            disabled={locked(p) && !yes}
            onChange={(m) => setMode(p.code, m)}
          />
        )}
        {p.code === NOTIFY_RIGHT && yes && notifyRoles}
        {p.scoped && (
          <div className="uk-nset-field">
            <span className="uk-nset-field__label">{tr("settings.whose_data")}</span>
            <Segmented
              label={tr("settings.whose", { e: capital(p.title) })}
              value={scope}
              options={[
                ["own", tr("settings.own")],
                ["all", tr("settings.all_word")],
              ] as const}
              disabled={!rightsEditable || needsAll(p.code) || (!mayAll(p) && scope === "own")}
              onChange={(sc) => setScope(p.code, sc)}
            />
          </div>
        )}
      </SettingLine>
    );
  };
  /** Название роли: занятое — ошибка у поля, без окна PIN-кода (замечания 12, 13 к b1.5). */
  const rename = (v: string): string | null => {
    const bad = roleNameError(v, roles ?? [], roleId ?? undefined);
    if (bad) return bad;
    const n = cleanRoleName(v);
    setName(n);
    setRenaming(false);
    if (n !== detail?.name) setSaving(true);
    return null;
  };
  const cards = () => {
    if (!detail) return { left: <Skeleton />, right: null };
    // Карточки — по двум колонкам примерно равной высоты, порядок сверху вниз сохраняется.
    const columns: { rows: number; cards: ReactNode[] }[] = [{ rows: 2, cards: [] }, { rows: 0, cards: [] }];
    const place = (rows: number, card: ReactNode) => {
      const c = pages || columns[0].rows <= columns[1].rows ? columns[0] : columns[1];
      c.rows += rows + 1;
      c.cards.push(card);
    };
    for (const pt of inArea.flatMap((x) => partsOf(x.items))) {
      place(
        pt.items.length,
        <SettingsGroup key={pt.title} title={pt.title}>
          {pt.items.some((p) => p.confirmable) && <SettingHead first={tr("settings.right_col")} second={tr("kit.pin")} />}
          {pt.items.map((p) => right(p, pt.items.some((x) => x.confirmable)))}
        </SettingsGroup>,
      );
    }
    // Владельцу доступны все блоки: он выбирает их только во «Внешнем виде» (ADR-0132).
    if (tab === "system" && !ownerRole) {
      place(
        HOME_BLOCKS.length,
        <SettingsGroup key="blocks" title={tr("settings.home_blocks")} hint={tr("settings.home_blocks_role")}>
          {HOME_BLOCKS.map(([k, t]) => (
            <SettingLine
              key={k}
              name={t}
              summary={k === "profit" && !on.has("home.profit") ? tr("settings.block_needs_right") : blocks.has(k) ? tr("settings.block_on") : tr("settings.block_off")}
              on={blocks.has(k)}
              disabled={k === "profit" && !on.has("home.profit")}
              onSwitch={() => toggleBlock(k)}
            />
          ))}
        </SettingsGroup>,
      );
    }
    return {
      left: (
        <>
          <SettingsGroup flat title={tr("settings.whole_section")} hint={!detail.editable ? tr("settings.owner_all_rights") : detail.permissions.some(locked) ? tr("settings.only_your_rights") : tr("settings.rights_at_once")}>
            <SettingLine
              name={tr("settings.all_rights")}
              summary={tr("settings.rights_allowed", { count: items.filter((p) => on.has(p.code)).length, items: items.length })}
              on={detail.editable ? full : undefined}
              onSwitch={detail.editable ? setAll : undefined}
            />
            <SettingLine
              name={tr("settings.confirm_personal")}
              summary={confirms.personal ? tr("settings.confirm_personal_on") : tr("settings.confirm_personal_off")}
              on={confirms.personal}
              onSwitch={() => setConfirms((c) => ({ ...c, personal: !c.personal }))}
            />
          </SettingsGroup>
          {columns[0].cards}
        </>
      ),
      right: columns[1].cards,
    };
  };

  const openRole = (id: string) => {
    setRoleId(id);
    pages?.onItem(id);
  };
  /** Телефон: сначала список ролей, внутри — выбранная. */
  const list = pages !== null && pages.item === null;
  const pickRole = (id: string) => (dirty && id !== roleId ? setLeaveTo(id) : openRole(id));
  const count = (r: RoleSummary) => `${r.permissions} ${plural(r.permissions, trForms("settings.right_forms"))}`;

  // Связи нет, а ролей ещё не загружали — не бесконечная загрузка, а «нет связи» (замечание 195).
  if (roles === null && (link.offline || error)) {
    return (
      <SettingsScreen tabs={<SettingsTabs current="roles" company={canCompany} roles />}>
        {error ? <ErrorBanner message={error} onRetry={() => void loadRoles()} /> : <EmptyState text={tr("settings.roles_offline")} />}
      </SettingsScreen>
    );
  }
  return (
    <SettingsScreen tabs={<SettingsTabs current="roles" company={canCompany} roles />}>
      {error && <ErrorBanner message={error} onRetry={() => void loadRoles()} />}
      {/* Роль — списком со счётом прав; карандаш рядом меняет название на месте (ADR-0086 п. 8). */}
      <div className="uk-nset-bar" role="group" aria-label={tr("settings.roles")}>
        {roles === null ? (
          <Skeleton />
        ) : renaming && detail ? (
          <RenameForm key={detail.role_id} name={name} onSave={rename} onCancel={() => setRenaming(false)} />
        ) : (
          <>
            {!pages && (
              <PickList label={tr("common.role")} value={roleId ?? ""} options={roles.map((r): [string, string] => [r.role_id, `${r.name} · ${count(r)}`])} onChange={pickRole} />
            )}
            {pages && !list && <SettingsName name={detail?.name} />}
            {/* Название «Владелец» меняет только владелец (замечание 566). */}
            {!list && (owner || !ownerRole) && (
              <HeadIcon icon="pencil" label={tr("settings.rename_role")} disabled={!detail} onClick={() => setRenaming(true)} />
            )}
            {!list && detail?.code === "custom" && (
              <HeadIcon icon="trash" label={tr("settings.delete_role")} title={dirty ? tr("settings.save_role_first") : tr("settings.delete_role")} disabled={dirty} onClick={() => setDeleting(true)} />
            )}
            {(list || !pages) && (
              <HeadButton label={tr("settings.create_role")} onClick={() => (dirty ? setLeaveTo(NEW_ROLE) : setCreating(true))} />
            )}
          </>
        )}
      </div>
      {list ? (
        roles?.map((r) => <SettingsEntry key={r.role_id} title={r.name} hint={count(r)} onClick={() => pickRole(r.role_id)} />)
      ) : (
        <>
          <AreaTabs label={tr("settings.program_sections")} value={tab} onChange={setTab} />
          <SettingsColumns {...cards()} />
        </>
      )}
      {detail && dirty && (
        <SettingsDock>
          <span>{tr("settings.role_changed", { name: detail.name })}</span>
          <Button variant="secondary" onClick={() => show(detail)}>
            {tr("common.revert")}
          </Button>
          <Button variant="primary" onClick={() => setSaving(true)}>
            {tr("settings.save_role")}
          </Button>
        </SettingsDock>
      )}

      {saving && detail && (
        <ActionConfirm group="roles"
          variant="pin"
          title={tr("settings.save_role_named", { name: name.trim() })}
          text={
            <>
              {tr("settings.rights_change_now")}
              {rightChanges(detail.permissions, on, own, confirms, detail.discount_free_bp ?? 0).map(([what, list]) => (
                <span key={what} className="uk-role-diff">
                  <b>{what}:</b> {list.join(", ")}
                </span>
              ))}
              {opensNothing(detail.permissions, on) && (
                <span className="uk-role-diff" role="alert">
                  <b>{tr("settings.role_opens_nothing")}</b>
                </span>
              )}
            </>
          }
          okLabel={tr("settings.save_role")}
          danger={false}
          onConfirm={save}
          onClose={() => setSaving(false)}
        />
      )}
      {leaveTo && (
        <ConfirmDialog
          title={tr("kit.changes_unsaved")}
          text={tr("settings.leave_role_question")}
          okLabel={tr("settings.leave_without_saving")}
          pin={false}
          onConfirm={async () => {
            if (leaveTo === NEW_ROLE) {
              if (detail) show(detail);
              setCreating(true);
            } else openRole(leaveTo);
            setLeaveTo(null);
          }}
          onClose={() => setLeaveTo(null)}
        />
      )}
      {deleting && detail && (
        <ActionConfirm group="roles"
          variant="pin"
          title={tr("settings.delete_role_question", { detail: detail.name })}
          text={tr("settings.delete_role_text")}
          okLabel={tr("settings.delete_role")}
          onConfirm={remove}
          onClose={() => setDeleting(false)}
        />
      )}
      {creating && roles && (
        <Dialog title={tr("settings.new_role")} onClose={() => setCreating(false)}>
          <CreateForm
            roles={roles}
            onCancel={() => setCreating(false)}
            onCreate={async (n, from) => {
              const d = await api.createRole(session, n, from);
              setCreating(false);
              await loadRoles();
              openRole(d.role_id);
              setToast(tr("settings.role_created", { d: d.name }));
            }}
          />
        </Dialog>
      )}
      {toast && <Toast top message={toast} onDone={() => setToast(null)} />}
    </SettingsScreen>
  );
}

/** Название роли на месте списка: Enter или «Сохранить» — дальше PIN-код, Esc — прежнее. */
function RenameForm({ name, onSave, onCancel }: { name: string; onSave: (v: string) => string | null; onCancel: () => void }) {
  const [value, setValue] = useState(name);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="uk-nset-rename"
      onSubmit={(e) => {
        e.preventDefault();
        setError(onSave(value));
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onCancel();
      }}
    >
      <TextField
        label={tr("settings.role_name")}
        value={value}
        maxLength={40}
        autoFocus
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          setValue(e.target.value);
          setError(null);
        }}
        error={error ?? undefined}
      />
      <Button onClick={onCancel}>{tr("kit.cancel")}</Button>
      <Button variant="primary" type="submit">
        {tr("kit.save")}
      </Button>
    </form>
  );
}

function CreateForm({
  roles,
  onCancel,
  onCreate,
}: {
  roles: RoleSummary[];
  onCancel: () => void;
  onCreate: (name: string, copyFrom: string | null) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [from, setFrom] = useState(roles.find((r) => r.code === "seller")?.role_id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const bad = roleNameError(name, roles);
    if (bad) return setError(bad);
    setBusy(true);
    setError(null);
    try {
      await onCreate(cleanRoleName(name), from || null);
    } catch (err) {
      setError(err instanceof RequestError ? err.message : tr("settings.role_create_failed"));
      setBusy(false);
    }
  };
  return (
    <form className="uk-pin-form" onSubmit={(e) => void submit(e)}>
      {/* Счётчик «12/40», ошибка «уже есть» уходит при изменении имени (замечание 28 к b1.3). */}
      <TextField
        label={tr("settings.role_name")}
        value={name}
        maxLength={40}
        autoFocus
        hint={`${name.length}/40`}
        onChange={(e) => {
          setName(e.target.value);
          setError(null);
        }}
        error={error ?? undefined}
      />
      <Select label={tr("settings.copy_role_rights")} value={from} onChange={(e) => setFrom(e.target.value)}>
        {roles
          .filter((r) => r.code !== "owner")
          .map((r) => (
            <option key={r.role_id} value={r.role_id}>
              {r.name}
            </option>
          ))}
        <option value="">{tr("settings.no_rights")}</option>
      </Select>
      <p className="uk-scr-page__lead">{tr("settings.new_role_hint")}</p>
      <div className="uk-dialog__actions">
        <Button onClick={onCancel}>{tr("kit.cancel")}</Button>
        <Button variant="primary" type="submit" disabled={busy}>
          {tr("settings.create_role")}
        </Button>
      </div>
    </form>
  );
}
