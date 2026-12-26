import { createContext, useCallback, useMemo, useState, type ReactNode } from "react";
import { CardTabsView, SettingsPages, sendScan, usePageForm, useScanTarget, type CardTabsBar, type Crumb, type NumberSettings, type SettingsPager } from "@retail/ui-kit";
import type { Me } from "@desktop/api/client";
import type { Section } from "@desktop/api/generated/Section";
import { CrumbsProvider } from "@desktop/app/crumbs";
import { AnalyticsSection } from "@desktop/modules/analytics/AnalyticsSection";
import { AssistantSection } from "@desktop/modules/assistant/AssistantSection";
import { ASSISTANT_SETTINGS_HASH, AssistantSettingsPage } from "@desktop/modules/assistant/AssistantSettingsPage";
import { MoneySection } from "@desktop/modules/money/MoneySection";
import { NOTIFY_SETTINGS_HASH } from "@desktop/modules/notify/notify";
import { NotifySettingsPage } from "@desktop/modules/notify/NotifySettingsPage";
import { SalesSection } from "@desktop/modules/sales/SalesSection";
import { LOOK_HASH, LookPage } from "@desktop/modules/settings/LookPage";
import { SettingsSection } from "@desktop/modules/settings/SettingsSection";
import { SettingsAccess } from "@desktop/modules/settings/tabs";
import { StaffSection } from "@desktop/modules/staff/StaffSection";
import { StockSection } from "@desktop/modules/stock/StockSection";
import { tr } from "../i18n";
import { CodeScanner } from "../scan/CodeScanner";
import { Btn, Chips, Header, IconBtn } from "../ui/parts";
import { useEnv } from "./env";
import { go, goBack, parseRoute } from "./nav";

/** Место в шапке для значков открытого документа: пока оно занято, лупы нет. */
export const HeadSlot = createContext<HTMLElement | null>(null);

/**
 * Экран программы для компьютера внутри телефона — для того, чего у телефона своего ещё нет (настройки, правка
 * документов, графики). Шапка и подразделы — телефона; свои вкладки и панель экрана скрыты в `style.css`.
 */
export function DesktopScreen({ hash, section, title, chips, onMenu, onBack, onSearch, onNumbers, onMe, onUnlink }: { hash: string; section: Section; title: string; chips: ReactNode; onMenu?: () => void; onBack?: () => void; onSearch: () => void; onNumbers: (n: NumberSettings) => void; onMe: (p: Partial<Me>) => void; onUnlink: () => void }) {
  const { session, me, onLock } = useEnv();
  const [crumbs, setCrumbs] = useState<Crumb[] | null>(null);
  const set = useCallback((c: Crumb[] | null) => setCrumbs(c), []);
  // Документ или форма открыты страницей поверх списка — «Назад» возвращает к списку.
  const page = usePageForm();
  const name = page?.title ?? (onBack ? crumbs?.at(-1)?.label : undefined) ?? title;
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  // Экран ждёт код сканера — телефон даёт ему камеру; экран открыл окно и код больше не ждёт — камера закрывается.
  const target = useScanTarget();
  const [camera, setCamera] = useState<number | null>(null);
  const pager = useSettingsPager(hash, section);
  return (
    <>
      <Header title={pager?.open ?? name} onMenu={page ? undefined : onMenu} onBack={page ? page.exit : onBack}>
        <div ref={setSlot} className="m-head__slot" />
        {target && <IconBtn icon="barcode" label={tr("m.scan")} onClick={() => setCamera(target.id)} />}
        <IconBtn icon="search" label={tr("kit.search")} onClick={onSearch} />
      </Header>
      {!page && chips}
      <div className="m-desk uk-frame__main" data-tabs={chips || pager ? "own" : undefined} data-page={pager?.open ? "" : undefined}>
        <CrumbsProvider set={set}>
          <SettingsAccess.Provider value={me.permissions}>
            <SettingsPages.Provider value={pager}>
              <HeadSlot.Provider value={slot}>
                <CardTabsView.Provider value={CardChips}>
                <Body hash={hash} section={section} session={session} me={me} onLock={onLock} onNumbers={onNumbers} onMe={onMe} onUnlink={onUnlink} />
                </CardTabsView.Provider>
              </HeadSlot.Provider>
            </SettingsPages.Provider>
          </SettingsAccess.Provider>
        </CrumbsProvider>
      </div>
      {target && camera === target.id && <CodeScanner title={name} many hint={target.says ?? undefined} tray={<Btn kind="main" onClick={() => setCamera(null)}>{tr("m.scan_done")}</Btn>} onCode={(code) => void sendScan(code)} onClose={() => setCamera(null)} />}
    </>
  );
}

const CardChips = ({ sections, current, onPick }: CardTabsBar) => (
  <Chips label={tr("m.card_sections")} items={[{ key: "", label: tr("m.main_data") }, ...sections.map((s) => ({ key: s, label: s }))]} current={current ?? ""} onPick={(k) => onPick(k || null)} />
);

/** «Настройки»: карточки вкладки — списком, выбранная — своей страницей со своим адресом: `?item=<роль>&card=<карточка>`. */
function useSettingsPager(hash: string, section: Section): SettingsPager | null {
  return useMemo(() => {
    if (section !== "settings") return null;
    const { tab, query } = parseRoute(hash);
    const item = query.get("item");
    const to = (q: Record<string, string | null>) => {
      const params = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => e[1] !== null)).toString();
      return `#/settings/${tab}${params && `?${params}`}`;
    };
    return {
      item,
      open: query.get("card"),
      onItem: (id) => (id === null ? goBack(to({})) : go(to({ item: id }))),
      onOpen: (card) => go(to({ item, card })),
    };
  }, [hash, section]);
}

function Body({ hash, section, session, me, onLock, onNumbers, onMe, onUnlink }: { hash: string; section: Section; session: string; me: Me; onLock: (reason: string | null) => void; onNumbers: (n: NumberSettings) => void; onMe: (p: Partial<Me>) => void; onUnlink: () => void }) {
  const company = me.permissions.includes("settings.company");
  const roles = me.permissions.includes("settings.roles");
  if (hash.startsWith(LOOK_HASH)) return <LookPage company={company} roles={roles} menuMode="hidden" onMenuMode={() => undefined} />;
  if (hash.startsWith(NOTIFY_SETTINGS_HASH)) return <NotifySettingsPage session={session} company={company} roles={roles} onLock={onLock} />;
  if (hash.startsWith(ASSISTANT_SETTINGS_HASH) && me.permissions.includes("settings.assistant")) return <AssistantSettingsPage session={session} company={company} roles={roles} onLock={onLock} />;
  switch (section) {
    case "stock":
      return <StockSection session={session} me={me} onLock={onLock} />;
    case "sales":
      return <SalesSection session={session} me={me} hash={hash} onLock={onLock} />;
    case "money":
      return <MoneySection session={session} storeName={me.store_name} hash={hash} permissions={me.permissions} onLock={onLock} />;
    case "staff":
      return <StaffSection session={session} me={me} hash={hash} onLock={onLock} />;
    case "analytics":
      return <AnalyticsSection session={session} storeName={me.store_name} hash={hash} permissions={me.permissions} onLock={onLock} />;
    case "assistant":
      return <AssistantSection session={session} me={me} hash={hash} onLock={onLock} />;
    case "settings":
      return <SettingsSection session={session} permissions={me.permissions} owner={me.is_owner} onLock={onLock} onNumbers={onNumbers} onSecurity={(security) => onMe({ security })} onStore={onMe} onUnlink={onUnlink} storeName={me.store_name} />;
    default:
      return null;
  }
}
