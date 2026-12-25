import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Button,
  ToolButton,
  ConfirmDialog,
  Dialog,
  ErrorBanner,
  PickList,
  plural,
  Select,
  Skeleton,
  TextField,
  Toast,
  useLeaveGuard,
  type ConfirmBy,
  SettingsScreen,
  Checkbox,
  DisclosureHead,
  Segmented,
  EmptyState,
} from "@retail/ui-kit";
import { api, RequestError, type RoleDetail, type RoleSummary } from "../../api/client";
import { useLink } from "../../api/link";
import { SettingsTabs } from "./tabs";
import { tr, trForms } from "../../i18n";

/** Блоки Главной (ТЗ 5.3): код на сервере → подпись. */
export const HOME_BLOCKS: [string, string][] = [
  ["store_kpi", tr("settings.block_kpi")],
  ["profit", tr("settings.block_profit")],
  ["my_sales", tr("settings.block_my_sales")],
  ["attention", tr("kit.notifications")],
  ["revenue_chart", tr("settings.block_revenue")],
  ["now_in_store", tr("settings.block_now")],
  ["top_products", tr("settings.block_top")],
  ["recent_events", tr("settings.block_events")],
];

/** Разделы прав в порядке меню (ТЗ 8.1). */
const MENU: string[] = [
  tr("kit.till"),
  tr("kit.home"),
  tr("common.sales"),
  tr("kit.stock"),
  tr("common.money"),
  tr("settings.analytics"),
  tr("kit.staff"),
  tr("settings.assistant"),
  tr("settings.settings"),
];

/**
 * Подзаголовки прав внутри раздела — как в макете Roles (решение заказчика к b1.2 п. 46: набор прав по ТЗ, вид — по
 * макету). Право без подзаголовка — в «Прочее».
 */
const PARTS: Record<string, [string, string[]][]> = {
  home: [[tr("settings.access"), ["home.view", "home.profit"]]],
  pos: [
    [tr("common.sale"), ["pos.sell", "pos.customer.find", "pos.sell.no_stock", "pos.return"]],
    [tr("settings.discounts"), ["pos.discount.birthday"]],
    [tr("settings.till_and_shift"), ["pos.shift.open_close", "pos.cash_in_out"]],
  ],
  sales: [
    [tr("settings.checks_and_orders"), ["sales.receipts.view", "sales.orders.manage"]],
    [tr("settings.customers_and_promos"), ["sales.customers.view", "sales.customers.edit", "sales.customers.delete", "sales.customers.edit_birthdate", "sales.promos.manage"]],
  ],
  stock: [
    [tr("common.goods"), ["stock.products.view", "stock.products.view_cost", "stock.products.edit", "stock.labels.print", "stock.places.manage", "stock.suppliers.manage"]],
    [
      tr("kit.operations"),
      ["stock.receipt.draft", "stock.receipt.post", "stock.writeoff.draft", "stock.writeoff.post", "stock.revalue.draft", "stock.revalue.post", "stock.inventory.count", "stock.inventory.post", "stock.unpost"],
    ],
  ],
  staff: [
    [tr("settings.employees"), ["staff.view", "staff.edit", "staff.badges", "staff.access.close", "staff.personal.view"]],
    [tr("settings.timesheet_and_pay"), ["staff.timesheet.view", "staff.payroll.pay"]],
  ],
  ai: [
    [tr("settings.chat"), ["ai.chat", "ai.dialogs.all"]],
    [tr("settings.kb_and_tickets"), ["ai.kb.edit", "ai.tickets.all"]],
  ],
};

/** Право с большой буквы — как в макете. */
export function capital(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Раздел прав по коду: «stock.receipt.post» — «stock»; название раздела приходит на языке программы. */
function sectionCode(items: RoleDetail["permissions"]): string {
  return items[0]?.code.split(".")[0] ?? "";
}

/** Подзаголовки раздела: права по `PARTS`, остальные — «Доступ» (или «Прочее», если подзаголовки есть). */
export function partsOf(items: RoleDetail["permissions"]): { title: string; items: RoleDetail["permissions"] }[] {
  const plan = PARTS[sectionCode(items)] ?? [];
  const used = new Set(plan.flatMap(([, codes]) => codes));
  const parts = plan.map(([title, codes]) => ({ title, items: items.filter((p) => codes.includes(p.code)) })).filter((p) => p.items.length > 0);
  const rest = items.filter((p) => !used.has(p.code));
  if (rest.length) parts.push({ title: plan.length ? tr("settings.misc") : tr("settings.access"), items: rest });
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

/**
 * Настройки › Роли и права (ТЗ 5.1, 9.9; ADR-0035 — решения заказчика к b1.6): выбор роли списком «Роль: Продавец ·
 * 18 прав» и «+ Создать роль»; роль открывается для просмотра, «Изменить» включает правку, внизу закреплены
 * «Отмена · Сохранить роль» (с PIN). Разделы прав — в порядке меню; у прав с областью — «свои / все». Права проверяет
 * сервер при каждом запросе.
 */
export function RolesPage({ session, onLock, canCompany = false }: { session: string; onLock: (reason: string | null) => void; canCompany?: boolean }) {
  const [roles, setRoles] = useState<RoleSummary[] | null>(null);
  const [roleId, setRoleId] = useState<string | null>(null);
  const [detail, setDetail] = useState<RoleDetail | null>(null);
  const [name, setName] = useState("");
  const [on, setOn] = useState<Set<string>>(new Set());
  /** Права с областью «свои» (замечание 31 к b1.6). */
  const [own, setOwn] = useState<Set<string>>(new Set());
  const [blocks, setBlocks] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** Режим правки: роль открывается только для просмотра (замечание 29 к b1.6). */
  const [editing, setEditing] = useState(false);
  /** Ошибка названия — под полем, а не плашкой вверху (замечания 12, 13 к b1.5). */
  const [nameErr, setNameErr] = useState<string | null>(null);
  useEffect(() => {
    setNameErr(null);
    setEditing(false);
  }, [roleId]);
  const [creating, setCreating] = useState(false);
  const link = useLink();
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
    setBlocks(new Set(d.home_blocks));
  }, []);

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
  const total = detail?.permissions.length ?? 0;
  const rightsEditable = (detail?.editable ?? false) && editing;
  const dirty =
    detail !== null &&
    (name.trim() !== detail.name ||
      detail.permissions.some((p) => p.granted !== on.has(p.code) || (p.scoped && p.granted && (p.scope === "own") !== own.has(p.code))) ||
      detail.home_blocks.length !== blocks.size ||
      detail.home_blocks.some((b) => !blocks.has(b)));
  // Уход на другую вкладку настроек или в другой раздел — вопрос о несохранённом (замечание 6 к b1.4).
  useLeaveGuard(dirty);

  const toggle = (code: string) => {
    if (!detail) return;
    const n = toggleRight(detail.permissions, on, code);
    setOn(n);
    // Нужному праву нужна область «все»: выплата зарплаты — по чужому табелю.
    const need = detail.permissions.find((p) => p.code === code)?.requires;
    if (need && n.has(code)) setScope(need, "all");
    // Есть только на свои записи — и выдаётся только на свои.
    const right = detail.permissions.find((p) => p.code === code);
    if (right && n.has(code) && !mayAll(right)) setScope(code, "own");
    // «Прибыль и маржа» на Главной и право её видеть — одно и то же.
    if (code === "home.profit" || !n.has("home.profit")) showProfit(n.has("home.profit"));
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
  const toggleSection = (items: RoleDetail["permissions"], full: boolean) =>
    setOn((s) => {
      const n = new Set(s);
      items.forEach((p) => {
        if (full) n.delete(p.code);
        else if (!locked(p)) n.add(p.code);
      });
      return n;
    });

  // Раздел раскрывается на месте: заголовок остаётся там, где его нажали (замечание 26 к b1.6).
  const anchor = useRef<{ el: HTMLElement; top: number } | null>(null);
  const flip = (title: string, el: HTMLElement) => {
    anchor.current = { el, top: el.getBoundingClientRect().top };
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(title)) n.delete(title);
      else n.add(title);
      return n;
    });
  };
  useLayoutEffect(() => {
    const a = anchor.current;
    anchor.current = null;
    if (!a || !a.el.isConnected) return;
    const delta = a.el.getBoundingClientRect().top - a.top;
    if (Math.abs(delta) < 1) return;
    let box: HTMLElement | null = a.el.parentElement;
    while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    if (box) box.scrollTop += delta;
    else window.scrollBy(0, delta);
  }, [open]);

  const save = async (by: ConfirmBy) => {
    if (!detail) return;
    const d = await api.saveRole(session, detail.role_id, {
      name: name.trim(),
      permissions: [...on],
      home_blocks: HOME_BLOCKS.map(([k]) => k).filter((k) => blocks.has(k)),
      confirmation: by.by === "pin" ? { by: "pin", pin: by.pin, user_id: by.user_id } : { by: "badge", code: by.code },
      own: [...own].filter((c) => on.has(c)),
    });
    show(d);
    setSaving(false);
    setEditing(false);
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
    await api.deleteRole(session, detail.role_id, by.by === "pin" ? { by: "pin", pin: by.pin, user_id: by.user_id } : { by: "badge", code: by.code });
    setDeleting(false);
    setToast(tr("settings.role_deleted", { detail: detail.name }));
    setRoleId(null);
    setDetail(null);
    await loadRoles();
  };

  // Разделы прав — подзаголовки в два столбца; блоки Главной — частью раздела «Главная», такими же галочками,
  // но считаются отдельно от прав (замечание 84 к b1.6).
  // У владельца нет блока продавца «Мои продажи и план» (ТЗ §5.3) — он не «недостающий»: серый с пояснением, в счёт
  // не входит (замечание 179).
  const ownerRole = detail?.code === "owner";
  const blockKeys = HOME_BLOCKS.map(([k]) => k).filter((k) => !(ownerRole && k === "my_sales"));
  const blocksOn = blockKeys.filter((k) => blocks.has(k)).length;
  const groups = sections.map((s) => {
    const parts = partsOf(s.items).map((pt) => ({
      title: pt.title,
      entries: pt.items.map((p) => ({
        key: p.code,
        label: `${capital(p.title)}${p.require_pin && on.has(p.code) ? " · PIN" : ""}`,
        checked: on.has(p.code),
        toggle: () => toggle(p.code),
        disabled: !rightsEditable || (locked(p) && !on.has(p.code)),
        onlyOwn: !mayAll(p),
        scope: p.scoped && on.has(p.code) ? (own.has(p.code) ? ("own" as const) : ("all" as const)) : null,
      })),
    }));
    const home = sectionCode(s.items) === "home";
    if (home) {
      parts.push({
        title: tr("settings.home_blocks"),
        entries: HOME_BLOCKS.map(([k, t]) =>
          ownerRole && k === "my_sales"
            ? { key: `block:${k}`, label: tr("settings.seller_block", { t }), checked: false, toggle: () => undefined, disabled: true, onlyOwn: false, scope: null }
            : { key: `block:${k}`, label: t, checked: blocks.has(k), toggle: () => toggleBlock(k), disabled: !editing || (k === "profit" && !on.has("home.profit")), onlyOwn: false, scope: null },
        ),
      });
    }
    const full = s.count === s.items.length && (!home || blocksOn === blockKeys.length);
    const none = s.count === 0 && (!home || blocksOn === 0);
    const setAll = () => {
      if (rightsEditable) {
        // Добавить больше нечего (остальное выдать нельзя) — раздел снимается.
        const clear = s.items.every((p) => on.has(p.code) || locked(p));
        toggleSection(s.items, clear);
        if (!clear) {
          s.items.forEach((p) => !on.has(p.code) && !mayAll(p) && setScope(p.code, "own"));
          s.items.forEach((p) => p.requires && !locked(p) && setScope(p.requires, "all"));
        }
      }
      if (home && editing) setBlocks(full ? new Set() : new Set(blockKeys));
    };
    const countText = home ? tr("settings.rights_and_blocks", { count: s.count, items: s.items.length, blocksOn, blockKeys: blockKeys.length }) : tr("settings.count_of", { count: s.count, items: s.items.length });
    const onTitles = parts.flatMap((pt) => pt.entries.filter((e) => e.checked).map((e) => e.label));
    return { title: s.title, parts, countText, full, none, setAll, onTitles, canAll: rightsEditable || (home && editing) };
  });

  const pickRole = (id: string) => (dirty && id !== roleId ? setLeaveTo(id) : setRoleId(id));

  // Связи нет, а ролей ещё не загружали — не бесконечная загрузка, а «нет связи» (замечание 195).
  if (roles === null && (link.offline || error)) {
    return (
      <SettingsScreen tabs={<SettingsTabs current="roles" company={canCompany} roles />} lead={tr("settings.roles_lead")}>
        {error ? <ErrorBanner message={error} onRetry={() => void loadRoles()} /> : <EmptyState text={tr("settings.roles_offline")} />}
      </SettingsScreen>
    );
  }
  return (
    <SettingsScreen tabs={<SettingsTabs current="roles" company={canCompany} roles />} lead={tr("settings.roles_lead")}>
      {error && <ErrorBanner message={error} onRetry={() => void loadRoles()} />}
      {/* Роль — выпадающим списком со счётчиком прав и «+ Создать роль» рядом, на всех ширинах (замечание 27 к b1.6). */}
      <div className="uk-roles__pick" role="group" aria-label={tr("settings.roles")}>
        {roles === null ? (
          <Skeleton />
        ) : (
          <span className="uk-roles__pick-list">
            <PickList
              label={tr("common.role")}
              value={roleId ?? ""}
              options={roles.map((r): [string, string] => [r.role_id, `${r.name} · ${r.permissions} ${plural(r.permissions, trForms("settings.right_forms"))}`])}
              onChange={pickRole}
            />
          </span>
        )}
        <Button variant="secondary" onClick={() => setCreating(true)}>
          {tr("settings.create_role_plus")}
        </Button>
      </div>

      <div className="uk-roles__edit uk-card">
        {!detail ? (
          <div aria-busy="true" aria-label={tr("settings.role_loading")}>
            <Skeleton />
            <Skeleton />
            <Skeleton />
          </div>
        ) : (
          <>
            <div className="uk-roles__name">
              <input
                aria-label={tr("settings.role_name")}
                className="uk-roles__name-input"
                value={name}
                maxLength={40}
                readOnly={!editing}
                aria-invalid={nameErr ? true : undefined}
                onChange={(e) => {
                  setName(e.target.value);
                  setNameErr(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setName(detail.name);
                    setNameErr(null);
                    e.currentTarget.blur();
                  }
                }}
              />
              {!editing && (
                // «✎ Изменить» — та же кнопка, что в карточке товара (замечание 231).
                <ToolButton icon="pencil" label={tr("common.edit")} text={tr("common.edit")} onClick={() => setEditing(true)} />
              )}
            </div>
            <span className={nameErr ? "uk-sp__err uk-roles__name-err" : "uk-roles__name-err"} role={nameErr ? "alert" : undefined}>
              {nameErr ?? ""}
            </span>
            {!detail.editable && <p className="uk-scr-page__lead">{tr("settings.owner_all_rights")}</p>}
            {rightsEditable && detail.permissions.some(locked) && <p className="uk-scr-page__lead">{tr("settings.only_your_rights")}</p>}
            <div className="uk-roles__bar">
              <span>
                {/* Тот же счёт, что в списке ролей: права без блоков Главной (замечания 25 к b1.3, 84 к b1.6). */}
                {tr("settings.rights_on")} <b>{on.size}</b> {tr("kit.of")} {total}
              </span>
              <Button variant="text" onClick={() => setOpen(new Set(groups.map((g) => g.title)))}>
                {tr("settings.expand_all")}
              </Button>
              <Button variant="text" onClick={() => setOpen(new Set())}>
                {tr("settings.collapse_all")}
              </Button>
            </div>
            {groups.map((g) => {
              const isOpen = open.has(g.title);
              return (
                <div key={g.title} className="uk-roles__sec">
                  <div className="uk-roles__sec-head">
                    <Checkbox label={tr("settings.whole_section", { g: g.title })} checked={g.full} mixed={!g.full && !g.none} disabled={!g.canAll} onChange={g.setAll} />
                    <DisclosureHead
                      open={isOpen}
                      onToggle={(e) => flip(g.title, e.currentTarget)}
                      aside={
                        <span className="uk-roles__count" data-state={g.full ? "full" : g.none ? "none" : "part"}>
                          {g.countText}
                        </span>
                      }
                    >
                      <b>{g.title}</b>
                      {!isOpen && <span className="uk-roles__sum">{g.none ? tr("settings.section_hidden") : g.full ? tr("settings.all_rights") : g.onTitles.join(" · ")}</span>}
                    </DisclosureHead>
                  </div>
                  {isOpen && (
                    <div className="uk-roles__parts">
                      {g.parts.map((pt) => (
                        <div key={pt.title} className="uk-roles__part" role="group" aria-label={pt.title}>
                          <span className="uk-roles__part-title">{pt.title}</span>
                          {pt.entries.map((e) => (
                            <span key={e.key} className="uk-roles__item">
                              <label className="uk-roles__item-label">
                                <input type="checkbox" checked={e.checked} disabled={e.disabled} onChange={e.toggle} />
                                <span>{e.label}</span>
                              </label>
                              {/* Область «свои / все» у чеков, табеля, обращений (ТЗ 5.1; замечание 31 к b1.6). */}
                              {e.scope && (
                                <Segmented
                                  label={tr("settings.whose", { e: e.label })}
                                  value={e.scope}
                                  options={[
                                    ["own", tr("settings.own")],
                                    ["all", tr("settings.all_word")],
                                  ] as const}
                                  disabled={!rightsEditable || needsAll(e.key) || (e.onlyOwn && e.scope === "own")}
                                  onChange={(sc) => setScope(e.key, sc)}
                                />
                              )}
                            </span>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            {!editing && detail.code === "custom" && (
              <div className="uk-roles__actions">
                <Button variant="danger" onClick={() => setDeleting(true)}>
                  {tr("settings.delete_role")}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
      {/* Правка — строка «Отмена · Сохранить роль» закреплена внизу экрана (замечание 30 к b1.6). */}
      {detail && editing && (
        <div className="uk-roles__dock">
          <Button
            onClick={() => {
              show(detail);
              setNameErr(null);
              setEditing(false);
            }}
          >
            {tr("kit.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={!dirty || !name.trim()}
            onClick={() => {
              // Занятое название — ошибка под полем сразу, без окна PIN (замечания 12, 13 к b1.5).
              const n = name.trim().toLowerCase();
              const twin = roles?.find((r) => r.role_id !== detail.role_id && r.name.trim().toLowerCase() === n);
              if (twin) setNameErr(tr("settings.role_exists", { twin: twin.name }));
              else setSaving(true);
            }}
          >
            {tr("settings.save_role")}
          </Button>
        </div>
      )}

      {saving && detail && (
        <ConfirmDialog
          variant="pin"
          title={tr("settings.save_role_named", { name: name.trim() })}
          text={tr("settings.rights_change_now")}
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
            setRoleId(leaveTo);
            setLeaveTo(null);
          }}
          onClose={() => setLeaveTo(null)}
        />
      )}
      {deleting && detail && (
        <ConfirmDialog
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
              setRoleId(d.role_id);
              setToast(tr("settings.role_created", { d: d.name }));
            }}
          />
        </Dialog>
      )}
      {toast && <Toast message={toast} onDone={() => setToast(null)} />}
    </SettingsScreen>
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
    if (!name.trim()) return setError(tr("settings.enter_role_name"));
    setBusy(true);
    setError(null);
    try {
      await onCreate(name.trim(), from || null);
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
