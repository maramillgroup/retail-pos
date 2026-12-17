import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Button, ConfirmDialog, Dialog, ErrorBanner, Select, Skeleton, TextField, Toast, type ConfirmBy } from "@retail/ui-kit";
import { api, RequestError, type RoleDetail, type RoleSummary } from "../../api/client";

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
export function RolesPage({ session, onLock }: { session: string; onLock: (reason: string | null) => void }) {
  const [roles, setRoles] = useState<RoleSummary[] | null>(null);
  const [roleId, setRoleId] = useState<string | null>(null);
  const [detail, setDetail] = useState<RoleDetail | null>(null);
  const [name, setName] = useState("");
  const [on, setOn] = useState<Set<string>>(new Set());
  const [blocks, setBlocks] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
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

  const menu = menuOf(on);
  const homes = HOME_BLOCKS.filter(([k]) => blocks.has(k)).map(([, t]) => t);

  return (
    <section className="page">
      <div className="tabs" role="tablist" aria-label="Настройки">
        <span className="tabs__tab" role="tab" aria-selected="true">
          Роли и права
        </span>
      </div>
      <p className="page__lead">Роли сотрудников и права доступа: какие разделы видны и какие действия разрешены</p>
      {error && <ErrorBanner message={error} onRetry={() => void loadRoles()} />}
      <div className="roles">
        <nav className="roles__list" aria-label="Роли">
          {roles === null ? (
            <Skeleton />
          ) : (
            roles.map((r) => (
              <button key={r.role_id} type="button" className="roles__role" aria-current={r.role_id === roleId ? "true" : undefined} onClick={() => setRoleId(r.role_id)}>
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
              <TextField label="Название роли" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
              {!editable && <p className="page__lead">У владельца все права — их не снять. Можно изменить название и блоки Главной.</p>}
              <div className="roles__bar">
                <span>
                  Включено <b>{on.size}</b> из {total}
                </span>
                <button type="button" className="uk-fp__reset" onClick={() => setOpen(new Set(sections.map((s) => s.title)))}>
                  Развернуть все
                </button>
                <button type="button" className="uk-fp__reset" onClick={() => setOpen(new Set())}>
                  Свернуть все
                </button>
              </div>
              {sections.map((s) => {
                const full = s.count === s.items.length;
                const none = s.count === 0;
                const isOpen = open.has(s.title);
                const onTitles = s.items.filter((p) => on.has(p.code)).map((p) => p.title);
                return (
                  <div key={s.title} className="roles__sec">
                    <div className="roles__sec-head">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={full ? "true" : none ? "false" : "mixed"}
                        aria-label={`Весь раздел «${s.title}»`}
                        className="roles__all"
                        data-state={full ? "full" : none ? "none" : "part"}
                        disabled={!editable}
                        onClick={() => toggleSection(s.items, full)}
                      />
                      <button type="button" className="roles__sec-title" aria-expanded={isOpen} onClick={() => flip(s.title)}>
                        <b>{s.title}</b>
                        {!isOpen && <span className="roles__sum">{none ? "Раздел скрыт" : full ? "Всё включено" : onTitles.join(" · ")}</span>}
                      </button>
                      <span className="uk-pill uk-pill--mute">
                        {s.count} из {s.items.length}
                      </span>
                    </div>
                    {isOpen && (
                      <div className="roles__items">
                        {s.items.map((p) => (
                          <label key={p.code} className="roles__item">
                            <input type="checkbox" checked={on.has(p.code)} disabled={!editable} onChange={() => toggle(p.code)} />
                            <span>
                              {p.title}
                              {p.require_pin && on.has(p.code) ? " · PIN" : ""}
                            </span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
              <div className="roles__sec">
                <div className="roles__sec-head">
                  <b>Блоки на Главной</b>
                </div>
                <div className="roles__items">
                  {HOME_BLOCKS.map(([k, t]) => (
                    <label key={k} className="roles__item">
                      <input
                        type="checkbox"
                        checked={blocks.has(k)}
                        onChange={() =>
                          setBlocks((b) => {
                            const n = new Set(b);
                            if (n.has(k)) n.delete(k);
                            else n.add(k);
                            return n;
                          })
                        }
                      />
                      <span>{t}</span>
                    </label>
                  ))}
                </div>
              </div>
              <div className="roles__actions">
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
            <b>Предпросмотр: {name || detail.name}</b>
            <span className="roles__label">Блоки на Главной</span>
            {homes.length ? (
              <ul>
                {homes.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            ) : (
              <span className="roles__sum">Нет блоков</span>
            )}
            <span className="roles__label">Меню</span>
            <ul aria-label="Меню роли">
              {menu.map((t) => (
                <li key={t}>{t}</li>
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
          onConfirm={save}
          onClose={() => setSaving(false)}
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
      <TextField label="Название роли" value={name} maxLength={40} autoFocus onChange={(e) => setName(e.target.value)} error={error ?? undefined} />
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
