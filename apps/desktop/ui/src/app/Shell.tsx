import { useCallback, useEffect, useMemo, useState } from "react";
import { Dialog, EmptyState, Icon, IconButton, Toast } from "@retail/ui-kit";
import type { Me } from "../api/client";
import { CrumbsContext, type Crumb } from "./crumbs";
import { GlobalSearch } from "./GlobalSearch";
import { RolesPage } from "../modules/settings/Roles";
import { StockSection } from "../modules/stock/StockSection";
import type { Section } from "../api/generated/Section";
import { ChangePinForm } from "./ChangePin";
import { defaultMenuMode, nextMenuMode, prefs, type MenuMode } from "./prefs";
import { SECTION_PLAN, defaultSection, sectionFromHash } from "./sections";

/** Каркас окна (ТЗ 8.1): верхняя полоса, боковое меню по правам, рабочая область. */
export function Shell({ me, session, onLock }: { me: Me; session: string; onLock: (reason: string | null) => void }) {
  const allowed = useMemo(() => me.menu.map((m) => m.section), [me]);
  const titles = useMemo(() => new Map(me.menu.map((m) => [m.section, m.title])), [me]);
  const [section, setSection] = useState<Section | null>(() => sectionFromHash(window.location.hash, allowed) ?? defaultSection(allowed));
  const [menuMode, setMenuMode] = useState<MenuMode>(() => prefs.menuMode() ?? defaultMenuMode(window.innerWidth));

  // Пока пользователь сам не выбрал режим меню, он следует ширине окна (8.5).
  useEffect(() => {
    const onResize = () => {
      if (prefs.menuMode() === null) setMenuMode(defaultMenuMode(window.innerWidth));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const [peek, setPeek] = useState(false);
  const [storeMenu, setStoreMenu] = useState(false);
  const [pinDialog, setPinDialog] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [crumbs, setCrumbs] = useState<Crumb[] | null>(null);

  useEffect(() => {
    const onHash = () => setSection(sectionFromHash(window.location.hash, allowed) ?? defaultSection(allowed));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [allowed]);

  useEffect(() => {
    if (section && sectionFromHash(window.location.hash, allowed) !== section) window.history.replaceState(null, "", `#/${section}`);
  }, [section, allowed]);

  const go = (s: Section) => {
    window.location.hash = `#/${s}`;
  };

  const toggleMenu = () => {
    const m = nextMenuMode(menuMode);
    setMenuMode(m);
    prefs.saveMenuMode(m);
  };

  const closePin = useCallback(() => setPinDialog(false), []);
  const clearToast = useCallback(() => setToast(null), []);
  const sidebarSections = allowed.filter((s) => s !== "pos");

  return (
    <div className="shell" data-menu={menuMode} data-peek={peek ? "true" : "false"}>
      <header className="topbar" aria-label="Верхняя полоса">
        <div className="topbar__nav">
          <IconButton label="Меню: полное, значки или скрытое" onClick={toggleMenu} onMouseEnter={() => setPeek(true)} onMouseLeave={() => setPeek(false)}>
            <Icon name="menu" />
          </IconButton>
          <IconButton label="Назад" onClick={() => window.history.back()}>
            <Icon name="back" />
          </IconButton>
          <span className="topbar__fwd">
            <IconButton label="Вперёд" onClick={() => window.history.forward()}>
              <Icon name="forward" />
            </IconButton>
          </span>
        </div>
        <nav className="topbar__crumbs" aria-label="Где вы">
          {(crumbs ?? (section ? [{ label: titles.get(section) ?? "" }] : [])).map((c, i, all) => (
            <span key={`${i}-${c.label}`} className="crumb">
              {i > 0 && (
                <span className="crumb__sep" aria-hidden="true">
                  ›
                </span>
              )}
              {i < all.length - 1 && c.href ? (
                <a className="crumb__link" href={c.href}>
                  {c.label}
                </a>
              ) : (
                <span aria-current={i === all.length - 1 ? "page" : undefined} className={i === all.length - 1 ? "crumb__last" : "crumb__link"}>
                  {c.label}
                </span>
              )}
            </span>
          ))}
        </nav>
        <GlobalSearch session={session} enabled={me.permissions.includes("stock.products.view")} onLock={() => onLock(null)} />
        <div className="topbar__store">
          <button type="button" className="store-btn" aria-haspopup="menu" aria-expanded={storeMenu} onClick={() => setStoreMenu(!storeMenu)}>
            <span className="brand-mark brand-mark--sm" aria-hidden="true">
              У
            </span>
            <span className="store-btn__name">{me.store_name}</span>
            <Icon name="chevronDown" size={14} />
          </button>
          {storeMenu && (
            <div className="store-menu" role="menu">
              <div className="store-menu__who">
                <span className="store-menu__user">{me.display_name}</span>
                <span className="store-menu__role">
                  {me.role_name} · {me.store_name}
                </span>
              </div>
              <button type="button" role="menuitem" className="store-menu__item" onClick={() => onLock("Сменить пользователя: отсканируйте бейдж или введите PIN-код")}>
                <Icon name="lock" size={18} />
                Сменить пользователя
              </button>
              <button
                type="button"
                role="menuitem"
                className="store-menu__item"
                onClick={() => {
                  setStoreMenu(false);
                  setPinDialog(true);
                }}
              >
                <Icon name="key" size={18} />
                Сменить свой PIN-код
              </button>
              {allowed.includes("settings") && (
                <button
                  type="button"
                  role="menuitem"
                  className="store-menu__item"
                  onClick={() => {
                    setStoreMenu(false);
                    go("settings");
                  }}
                >
                  <Icon name="settings" size={18} />
                  Настройки
                </button>
              )}
              <span className="store-menu__version">Версия {__APP_VERSION__}</span>
            </div>
          )}
        </div>
      </header>

      <div className="shell__body">
        <div className="sidebar-slot">
          <nav className="sidebar" aria-label="Главное меню" onMouseEnter={() => setPeek(true)} onMouseLeave={() => setPeek(false)}>
            {allowed.includes("pos") && (
              <a href="#/pos" className="sidebar__rmk" aria-current={section === "pos" ? "page" : undefined} title="РМК">
                <Icon name="pos" size={22} />
                <span className="sidebar__label sidebar__label--rmk">РМК</span>
              </a>
            )}
            {sidebarSections.map((s) => (
              <a key={s} href={`#/${s}`} className="sidebar__item" aria-current={section === s ? "page" : undefined} title={titles.get(s)}>
                <Icon name={s} />
                <span className="sidebar__label">{titles.get(s)}</span>
              </a>
            ))}
          </nav>
        </div>
        <CrumbsContext.Provider value={setCrumbs}>
        <main className="workspace" onClick={() => storeMenu && setStoreMenu(false)}>
          {section === null ? (
            <EmptyState text="Нет доступных разделов. Обратитесь к владельцу" />
          ) : section === "settings" && me.permissions.includes("settings.roles") ? (
            <RolesPage session={session} onLock={onLock} />
          ) : section === "stock" ? (
            <StockSection session={session} me={me} onLock={onLock} />
          ) : (
            <div className="uk-card">
              <EmptyState text={SECTION_PLAN[section]} />
            </div>
          )}
        </main>
        </CrumbsContext.Provider>
      </div>

      {pinDialog && (
        <Dialog title="Сменить свой PIN-код" onClose={closePin}>
          <ChangePinForm
            session={session}
            knownCurrent={null}
            forced={false}
            onDone={() => {
              setPinDialog(false);
              setToast("PIN-код изменён");
            }}
            onCancel={closePin}
          />
        </Dialog>
      )}
      {toast && <Toast message={toast} onDone={clearToast} />}
    </div>
  );
}
