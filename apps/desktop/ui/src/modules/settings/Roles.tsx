import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Button, ConfirmDialog, Dialog, ErrorBanner, Icon, Select, Skeleton, TextField, Toast, useLeaveGuard, type ConfirmBy } from "@retail/ui-kit";
import { api, RequestError, type RoleDetail, type RoleSummary } from "../../api/client";
import { SettingsTabs } from "./tabs";

/** Блоки Главной (ТЗ 5.3): код на сервере → подпись. */
export const HOME_BLOCKS: [string, string][] = [
  ["store_kpi", "Показатели магазина"],
  ["profit", "Прибыль и маржа"],
  ["my_sales", "Мои продажи и план"],
  ["attention", "Требует внимания"],
  ["revenue_chart", "Выручка по дням"],
  ["now_in_store", "Сейчас в магазине"],
  ["top_products", "Топ товаров"],
  ["recent_events", "Последние события"],
];

/** Пункт меню виден, если у роли есть хоть одно право его раздела (предпросмотр меню роли, ТЗ 9.9). */
const MENU: [string, string][] = [
  ["РМК", "pos."],
  ["Главная", "home."],
  ["Продажи", "sales."],
  ["Склад", "stock."],
  ["Деньги", "money."],
  ["Аналитика", "analytics."],
  ["Персонал", "staff."],
  ["Помощник", "ai."],
  ["Настройки", "settings."],
];

/**
 * Подзаголовки прав внутри раздела — как в макете Roles (решение заказчика к b1.2 п. 46: набор прав по ТЗ, вид — по
 * макету). Право без подзаголовка — в «Прочее».
 */
const PARTS: Record<string, [string, string[]][]> = {
  Главная: [["Доступ", ["home.view", "home.profit"]]],
  РМК: [
    ["Продажа", ["pos.sell", "pos.customer.find", "pos.return"]],
    ["Скидки", ["pos.discount.manual", "pos.discount.birthday"]],
    ["Касса и смена", ["pos.shift.open_close", "pos.cash_in_out"]],
  ],
  Продажи: [
    ["Чеки и заказы", ["sales.receipts.view", "sales.orders.manage"]],
    ["Покупатели и акции", ["sales.customers.view", "sales.customers.delete", "sales.customers.edit_birthdate", "sales.promos.manage"]],
  ],
  Склад: [
    ["Товары", ["stock.products.view", "stock.products.view_cost", "stock.products.edit", "stock.labels.print", "stock.places.manage", "stock.suppliers.manage"]],
    [
      "Операции",
      ["stock.receipt.draft", "stock.receipt.post", "stock.writeoff.draft", "stock.writeoff.post", "stock.revalue.draft", "stock.revalue.post", "stock.inventory.count", "stock.inventory.post", "stock.unpost"],
    ],
  ],
  Персонал: [
    ["Сотрудники", ["staff.view", "staff.edit", "staff.badges", "staff.access.close"]],
    ["Табель и зарплата", ["staff.timesheet.view", "staff.payroll.pay"]],
  ],
  Помощник: [
    ["Чат", ["ai.chat", "ai.dialogs.all"]],
    ["База знаний и обращения", ["ai.kb.edit", "ai.tickets.all"]],
  ],
};

/** Право с большой буквы — как в макете. */
export function capital(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Подзаголовки раздела: права по `PARTS`, остальные — «Доступ» (или «Прочее», если подзаголовки есть). */
export function partsOf(section: string, items: RoleDetail["permissions"]): { title: string; items: RoleDetail["permissions"] }[] {
  const plan = PARTS[section] ?? [];
  const used = new Set(plan.flatMap(([, codes]) => codes));
  const parts = plan.map(([title, codes]) => ({ title, items: items.filter((p) => codes.includes(p.code)) })).filter((p) => p.items.length > 0);
  const rest = items.filter((p) => !used.has(p.code));
  if (rest.length) parts.push({ title: plan.length ? "Прочее" : "Доступ", items: rest });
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

/** Меню роли по её правам. */
export function menuOf(on: Set<string>): string[] {
  return MENU.filter(([, prefix]) => [...on].some((c) => c.startsWith(prefix))).map(([t]) => t);
}

/**
 * Настройки › Роли и права (макет Roles; ТЗ 5.1, 9.9): роли слева, «+ Создать роль» (права из выбранной роли или
 * пустые); у роли — название, разделы прав галочками (раздел: всё / ничего / частично, «N из M»), блоки Главной,
 * предпросмотр меню и Главной; «Сохранить роль» — с PIN. Права проверяет сервер при каждом запросе.
 */
export function RolesPage({ session, onLock, canCompany = false }: { session: string; onLock: (reason: string | null) => void; canCompany?: boolean }) {
  const [roles, setRoles] = useState<RoleSummary[] | null>(null);
  const [roleId, setRoleId] = useState<string | null>(null);
  const [detail, setDetail] = useState<RoleDetail | null>(null);
  const [name, setName] = useState("");
  const [on, setOn] = useState<Set<string>>(new Set());
  const [blocks, setBlocks] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** Ошибка названия — под полем, а не плашкой вверху (замечания 12, 13 к b1.5). */
  const [nameErr, setNameErr] = useState<string | null>(null);
  useEffect(() => setNameErr(null), [roleId]);
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const fail = useCallback(
    (e: unknown, text: string) => {
      if (e instanceof RequestError && e.status === 401) onLock(null);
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
      fail(e, "Не удалось загрузить роли");
    }
  }, [session, fail]);

  useEffect(() => {
    void loadRoles();
  }, [loadRoles]);

  const show = useCallback((d: RoleDetail) => {
    setDetail(d);
    setName(d.name);
    setOn(new Set(d.permissions.filter((p) => p.granted).map((p) => p.code)));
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
      .catch((e: unknown) => live && fail(e, "Не удалось загрузить роль"));
    return () => {
      live = false;
    };
  }, [session, roleId, show, fail]);

  const sections = useMemo(() => (detail ? sectionsOf(detail.permissions, on) : []), [detail, on]);
  const total = detail?.permissions.length ?? 0;
  const editable = detail?.editable ?? false;
  const dirty =
    detail !== null &&
    (name.trim() !== detail.name ||
      detail.permissions.some((p) => p.granted !== on.has(p.code)) ||
      detail.home_blocks.length !== blocks.size ||
      detail.home_blocks.some((b) => !blocks.has(b)));
  // Уход на другую вкладку настроек или в другой раздел — вопрос о несохранённом (замечание 6 к b1.4).
  useLeaveGuard(dirty);

  const toggle = (code: string) =>
    setOn((s) => {
      const n = new Set(s);
      if (n.has(code)) n.delete(code);
      else n.add(code);
      return n;
    });
  const toggleSection = (items: RoleDetail["permissions"], full: boolean) =>
    setOn((s) => {
      const n = new Set(s);
      items.forEach((p) => (full ? n.delete(p.code) : n.add(p.code)));
      return n;
    });
  const flip = (title: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(title)) n.delete(title);
      else n.add(title);
      return n;
    });

  const save = async (by: ConfirmBy) => {
    if (!detail) return;
    const d = await api.saveRole(session, detail.role_id, {
      name: name.trim(),
      permissions: [...on],
      home_blocks: HOME_BLOCKS.map(([k]) => k).filter((k) => blocks.has(k)),
      confirmation: by.by === "pin" ? { by: "pin", pin: by.pin, user_id: by.user_id } : { by: "badge", code: by.code },
    });
    show(d);
    setSaving(false);
    setToast(`Роль «${d.name}» сохранена`);
    void loadRoles();
  };

  const toggleBlock = (k: string) =>
    setBlocks((b) => {
      const n = new Set(b);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  // «Сохранено» после сохранения — пока роль снова не изменили (замечание 48 к b1.2).
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (dirty) setSaved(false);
  }, [dirty]);
  const [deleting, setDeleting] = useState(false);
  // Галочки изменены — переход к другой роли с вопросом (замечание 9 к b1.3).
  const [leaveTo, setLeaveTo] = useState<string | null>(null);

  // Название — крупно со ✎: Enter сохраняет сразу, Esc возвращает прежнее (решение заказчика к b1.2 п. 46).
  const saveName = async () => {
    if (!detail) return;
    const n = name.trim();
    if (!n || n === detail.name) return setName(detail.name);
    const twin = roles?.find((r) => r.role_id !== detail.role_id && r.name.trim().toLowerCase() === n.toLowerCase());
    if (twin) return setNameErr(`Роль «${twin.name}» уже есть — выберите другое название`);
    try {
      await api.renameRole(session, detail.role_id, n);
      setDetail({ ...detail, name: n });
      setSaved(true);
      setToast(`Роль «${n}» сохранена`);
      void loadRoles();
    } catch (e) {
      if (e instanceof RequestError && e.status !== 401) setNameErr(e.message);
      else fail(e, "Не удалось переименовать роль");
    }
  };

  const remove = async (by: ConfirmBy) => {
    if (!detail) return;
    await api.deleteRole(session, detail.role_id, by.by === "pin" ? { by: "pin", pin: by.pin, user_id: by.user_id } : { by: "badge", code: by.code });
    setDeleting(false);
    setToast(`Роль «${detail.name}» удалена`);
    setRoleId(null);
    setDetail(null);
    await loadRoles();
  };

  // Разделы прав — подзаголовки в два столбца; блоки Главной — частью раздела «Главная», такими же галочками
  // (замечания 46, 48 к b1.2).
  const groups = sections.map((s) => {
    const parts = partsOf(s.title, s.items).map((pt) => ({
      title: pt.title,
      entries: pt.items.map((p) => ({
        key: p.code,
        label: `${capital(p.title)}${p.require_pin && on.has(p.code) ? " · PIN" : ""}`,
        checked: on.has(p.code),
        toggle: () => toggle(p.code),
        disabled: !editable,
      })),
    }));
    let count = s.count;
    let all = s.items.length;
    const home = s.title === "Главная";
    if (home) {
      parts.push({
        title: "Блоки на Главной",
        entries: HOME_BLOCKS.map(([k, t]) => ({ key: `block:${k}`, label: t, checked: blocks.has(k), toggle: () => toggleBlock(k), disabled: false })),
      });
      count += blocks.size;
      all += HOME_BLOCKS.length;
    }
    const full = count === all;
    const setAll = () => {
      if (editable) toggleSection(s.items, s.count === s.items.length && (!home || blocks.size === HOME_BLOCKS.length));
      if (home) setBlocks(full ? new Set() : new Set(HOME_BLOCKS.map(([k]) => k)));
    };
    const onTitles = parts.flatMap((pt) => pt.entries.filter((e) => e.checked).map((e) => e.label));
    return { title: s.title, parts, count, all, full, none: count === 0, setAll, onTitles, canAll: editable || home };
  });
  const menu = menuOf(on);
  const homes = HOME_BLOCKS.filter(([k]) => blocks.has(k)).map(([, t]) => t);
  const menuCards = menu.map((m) => ({ title: m, items: (detail?.permissions ?? []).filter((p) => p.section === m && on.has(p.code)).map((p) => capital(p.title)) }));

  return (
    <section className="page">
      <SettingsTabs current="roles" company={canCompany} roles />
      <p className="page__lead">Роли сотрудников и права доступа: какие разделы видны и какие действия разрешены</p>
      {error && <ErrorBanner message={error} onRetry={() => void loadRoles()} />}
      <div className="roles">
        <nav className="roles__list" aria-label="Роли">
          {roles === null ? (
            <Skeleton />
          ) : (
            roles.map((r) => (
              <button key={r.role_id} type="button" className="roles__role" aria-current={r.role_id === roleId ? "true" : undefined} onClick={() => (dirty && r.role_id !== roleId ? setLeaveTo(r.role_id) : setRoleId(r.role_id))}>
                <b>{r.name}</b>
                <span>прав: {r.permissions}</span>
              </button>
            ))
          )}
          <Button variant="secondary" onClick={() => setCreating(true)}>
            + Создать роль
          </Button>
        </nav>

        <div className="roles__edit uk-card">
          {!detail ? (
            <div aria-busy="true" aria-label="Загрузка роли">
              <Skeleton />
              <Skeleton />
              <Skeleton />
            </div>
          ) : (
            <>
              <div className="roles__name">
                <input
                  aria-label="Название роли"
                  className="roles__name-input"
                  value={name}
                  maxLength={40}
                  aria-invalid={nameErr ? true : undefined}
                  onChange={(e) => {
                    setName(e.target.value);
                    setNameErr(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void saveName();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setName(detail.name);
                      setNameErr(null);
                      e.currentTarget.blur();
                    }
                  }}
                />
                <button type="button" className="roles__name-edit" aria-label="Изменить название" title="Изменить название: Enter — сохранить, Esc — отменить" onClick={(e) => (e.currentTarget.previousElementSibling as HTMLInputElement | null)?.focus()}>
                  <Icon name="pencil" size={18} strokeWidth={2} />
                </button>
              </div>
              <span className={nameErr ? "uk-sp__err roles__name-err" : "roles__name-err"} role={nameErr ? "alert" : undefined}>
                {nameErr ?? ""}
              </span>
              {!editable && <p className="page__lead">У владельца все права — их не снять. Можно изменить название и блоки Главной.</p>}
              <div className="roles__bar">
                <span>
                  {/* Тот же счёт, что в списке ролей: права без блоков Главной (замечание 25 к b1.3). */}
                  Включено прав: <b>{on.size}</b> из {total}
                </span>
                <button type="button" className="uk-fp__reset" onClick={() => setOpen(new Set(groups.map((g) => g.title)))}>
                  Развернуть все
                </button>
                <button type="button" className="uk-fp__reset" onClick={() => setOpen(new Set())}>
                  Свернуть все
                </button>
              </div>
              {groups.map((g) => {
                const isOpen = open.has(g.title);
                return (
                  <div key={g.title} className="roles__sec">
                    <div className="roles__sec-head">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={g.full ? "true" : g.none ? "false" : "mixed"}
                        aria-label={`Весь раздел «${g.title}»`}
                        className="roles__all"
                        data-state={g.full ? "full" : g.none ? "none" : "part"}
                        disabled={!g.canAll}
                        onClick={g.setAll}
                      />
                      <button type="button" className="roles__sec-title" aria-expanded={isOpen} onClick={() => flip(g.title)}>
                        <span className="roles__sec-name">
                          <b>{g.title}</b>
                          {!isOpen && <span className="roles__sum">{g.none ? "Раздел скрыт" : g.full ? "Всё включено" : g.onTitles.join(" · ")}</span>}
                        </span>
                        <span className="roles__count" data-state={g.full ? "full" : g.none ? "none" : "part"}>
                          {g.count} из {g.all}
                        </span>
                        <Icon name="chevronDown" size={18} strokeWidth={2} className="roles__chev" data-open={isOpen ? "true" : undefined} />
                      </button>
                    </div>
                    {isOpen && (
                      <div className="roles__parts">
                        {g.parts.map((pt) => (
                          <div key={pt.title} className="roles__part" role="group" aria-label={pt.title}>
                            <span className="roles__part-title">{pt.title}</span>
                            {pt.entries.map((e) => (
                              <label key={e.key} className="roles__item">
                                <input type="checkbox" checked={e.checked} disabled={e.disabled} onChange={e.toggle} />
                                <span>{e.label}</span>
                              </label>
                            ))}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
              <div className="roles__actions">
                {detail.code === "custom" && (
                  <Button variant="ghost" onClick={() => setDeleting(true)}>
                    Удалить роль
                  </Button>
                )}
                {saved && !dirty && (
                  <span className="roles__saved" aria-live="polite">
                    Сохранено
                  </span>
                )}
                <Button variant="ghost" disabled={!dirty} onClick={() => show(detail)}>
                  Отменить
                </Button>
                <Button variant="primary" disabled={!dirty || !name.trim()} onClick={() => setSaving(true)}>
                  Сохранить роль
                </Button>
              </div>
            </>
          )}
        </div>

        {detail && (
          <aside className="roles__preview uk-card" aria-label={`Предпросмотр: ${name || detail.name}`}>
            <h2 className="roles__preview-title">Предпросмотр: {name || detail.name}</h2>
            <span className="roles__label">Блоки на Главной</span>
            {homes.length ? (
              <div className="roles__chips">
                {homes.map((t) => (
                  <span key={t} className="roles__chip">
                    {t}
                  </span>
                ))}
              </div>
            ) : (
              <span className="roles__sum">Нет блоков</span>
            )}
            <span className="roles__label">Меню</span>
            <ul className="roles__menu" aria-label="Меню роли">
              {menuCards.map((m) => (
                <li key={m.title} className="roles__menu-card">
                  <b>{m.title}</b>
                  <span>{m.items.join(" · ")}</span>
                </li>
              ))}
            </ul>
          </aside>
        )}
      </div>

      {saving && detail && (
        <ConfirmDialog
          variant="pin"
          title={`Сохранить роль «${name.trim()}»`}
          text="Права изменятся сразу у всех сотрудников с этой ролью."
          okLabel="Сохранить роль"
          danger={false}
          onConfirm={async (by) => {
            await save(by);
            setSaved(true);
          }}
          onClose={() => setSaving(false)}
        />
      )}
      {leaveTo && (
        <ConfirmDialog
          title="Изменения не сохранены"
          text="Перейти к другой роли без сохранения? Отмеченные галочки пропадут."
          okLabel="Перейти без сохранения"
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
          title={`Удалить роль «${detail.name}»?`}
          text="Удалить можно роль, у которой нет сотрудников. Встроенные роли не удаляются."
          okLabel="Удалить роль"
          onConfirm={remove}
          onClose={() => setDeleting(false)}
        />
      )}
      {creating && roles && (
        <Dialog title="Новая роль" onClose={() => setCreating(false)}>
          <CreateForm
            roles={roles}
            onCancel={() => setCreating(false)}
            onCreate={async (n, from) => {
              const d = await api.createRole(session, n, from);
              setCreating(false);
              await loadRoles();
              setRoleId(d.role_id);
              setToast(`Роль «${d.name}» создана — отметьте галочками, что она может делать`);
            }}
          />
        </Dialog>
      )}
      {toast && <Toast message={toast} onDone={() => setToast(null)} />}
    </section>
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
    if (!name.trim()) return setError("Введите название роли");
    setBusy(true);
    setError(null);
    try {
      await onCreate(name.trim(), from || null);
    } catch (err) {
      setError(err instanceof RequestError ? err.message : "Не удалось создать роль");
      setBusy(false);
    }
  };
  return (
    <form className="pin-form" onSubmit={(e) => void submit(e)}>
      {/* Счётчик «12/40», ошибка «уже есть» уходит при изменении имени (замечание 28 к b1.3). */}
      <TextField
        label="Название роли"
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
      <Select label="Взять права из" value={from} onChange={(e) => setFrom(e.target.value)}>
        {roles
          .filter((r) => r.code !== "owner")
          .map((r) => (
            <option key={r.role_id} value={r.role_id}>
              {r.name}
            </option>
          ))}
        <option value="">Пустая</option>
      </Select>
      <p className="page__lead">После создания отметьте галочками, что роль может делать.</p>
      <div className="uk-dialog__actions">
        <Button onClick={onCancel}>Отмена</Button>
        <Button variant="primary" type="submit" disabled={busy}>
          Создать роль
        </Button>
      </div>
    </form>
  );
}
