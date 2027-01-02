import { createContext, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CardTabsView, PhoneContext, SettingsPages, setPageHost, usePageForm, type CardTabsBar, type Crumb, type NumberSettings, type SettingsPager } from "@retail/ui-kit";
import type { Me } from "@desktop/api/client";
import type { Section } from "@desktop/api/generated/Section";
import { CrumbsProvider } from "@desktop/app/crumbs";
import { AnalyticsSection } from "@desktop/modules/analytics/AnalyticsSection";
import { AssistantSection } from "@desktop/modules/assistant/AssistantSection";
import { ASSISTANT_SETTINGS_HASH, AssistantSettingsPage } from "@desktop/modules/assistant/AssistantSettingsPage";
import { MoneySection } from "@desktop/modules/money/MoneySection";
import { NOTIFY_SETTINGS_HASH } from "@desktop/modules/notify/notify";
import { NotifySettingsPage } from "@desktop/modules/notify/NotifySettingsPage";
import { PartnersSection } from "@desktop/modules/partners/PartnersSection";
import { SalesSection } from "@desktop/modules/sales/SalesSection";
import { LOOK_HASH, LookPage } from "@desktop/modules/settings/LookPage";
import { SettingsSection } from "@desktop/modules/settings/SettingsSection";
import { SettingsAccess } from "@desktop/modules/settings/tabs";
import { StaffSection } from "@desktop/modules/staff/StaffSection";
import { StockSection } from "@desktop/modules/stock/StockSection";
import { tr } from "../i18n";
import { useScanTool } from "../scan/ScanTool";
import { HeadSlot } from "../ui/Bar";
import { Chips, Header, IconBtn } from "../ui/parts";
import { useEnv } from "./env";
import { phoneKit } from "./kit";
import { go, goBack, parseRoute, useBackLayer } from "./nav";

/** Шапка открытого черновика: строка под названием, а пока выбирают строки — «Выбрано: 2» и крестик (ADR-0149). */
export interface HeadText {
  sub: string;
  title?: string;
  onClose?: () => void;
  /** Черновик или правка: вместо стрелки — крестик. */
  edits?: boolean;
}
export const HeadSub = createContext<(head: HeadText | null) => void>(() => undefined);

/** Документы: у них своя шапка — крестик или стрелка, название, галочка. */
const DOCS = /^#\/(stock\/(receipts|writeoffs|revaluations|inventory)|sales\/(orders|promos))\b/;

/**
 * Экран программы для компьютера внутри телефона — для того, чего у телефона своего ещё нет (настройки, правка
 * документов, графики). Шапка и подразделы — телефона; свои вкладки и панель экрана скрыты в `style.css`.
 */
export function DesktopScreen({ hash, section, title, chips, onBack, onSearch, onNumbers, onMe, onUnlink, edit, inside }: { hash: string; edit?: boolean; inside: boolean; section: Section; title: string; chips: ReactNode; onBack?: () => void; onSearch: () => void; onNumbers: (n: NumberSettings) => void; onMe: (p: Partial<Me>) => void; onUnlink: () => void }) {
  const { session, me, onLock } = useEnv();
  const [crumbs, setCrumbs] = useState<Crumb[] | null>(null);
  const set = useCallback((c: Crumb[] | null) => setCrumbs(c), []);
  // Документ или форма открыты страницей поверх списка — «Назад» возвращает к списку.
  const page = usePageForm();
  const name = page?.title ?? (inside ? crumbs?.at(-1)?.label : undefined) ?? title;
  const [sub, setSub] = useState<HeadText | null>(null);
  // В документе лупа и сканер — внизу и только там, где ищут товар (ADR-0149).
  const inDoc = page ? page.doc !== undefined : sub !== null || (inside && DOCS.test(hash));
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const scan = useScanTool(name);
  const [item, setItem] = useState<string | null>(null);
  const pager = useSettingsPager(hash, section, setItem);
  const env = useEnv();
  const { toast } = env;
  const leave = useRef(onBack);
  leave.current = onBack;
  // «Изменить» в карточке: сразу поля, закрыли их — снова карточка (ADR-0127).
  const kit = useMemo(
    () =>
      phoneKit(
        slot,
        edit
          ? {
              icon: "pencil",
              started: false,
              onMissing: (why) => {
                toast(why ?? tr("kit.no_rights"));
                leave.current?.();
              },
            }
          : undefined,
        scan.open,
        (text, pick) => setSub(text === null ? null : { sub: text, ...pick }),
      ),
    [slot, edit, toast, scan.open],
  );
  const was = useRef(false);
  useEffect(() => {
    if (edit && was.current && !page) leave.current?.();
    was.current = page !== null;
  }, [edit, page]);
  return (
    <>
      <Header title={(!page && sub?.title) || (pager?.open ?? (pager?.item ? item : null) ?? name)} sub={page ? page.sub : sub?.sub} close={!page && sub?.onClose ? tr("common.clear_selection") : (page ? page.doc === "edit" : sub?.edits) ? tr("kit.close") : undefined} onBack={page ? page.exit : (sub?.onClose ?? onBack)}>
        <div ref={setSlot} className="m-head__slot" hidden={page ? !page.doc : sub?.onClose !== undefined} />
        {!inDoc && (
          <>
            {scan.button}
            <IconBtn icon="search" label={tr("kit.search")} onClick={onSearch} />
          </>
        )}
      </Header>
      {sub?.onClose && !page && <BackLayer onClose={sub.onClose} />}
      {!page && chips}
      <div ref={setPageHost} className="m-desk uk-frame__main" data-covered={page || edit ? "" : undefined} data-tabs={chips || pager ? "own" : undefined} data-page={pager?.open ? "" : undefined}>
        <CrumbsProvider set={set}>
          <SettingsAccess.Provider value={me.permissions}>
            <SettingsPages.Provider value={pager}>
              <PhoneContext.Provider value={kit}>
              <HeadSlot.Provider value={slot}>
              <HeadSub.Provider value={setSub}>
                <CardTabsView.Provider value={CardChips}>
                <Body hash={hash} section={section} session={session} me={me} onLock={onLock} onNumbers={onNumbers} onMe={onMe} onUnlink={onUnlink} />
                </CardTabsView.Provider>
              </HeadSub.Provider>
              </HeadSlot.Provider>
              </PhoneContext.Provider>
            </SettingsPages.Provider>
          </SettingsAccess.Provider>
        </CrumbsProvider>
      </div>
      {scan.view}
    </>
  );
}

/** «Назад» телефона сначала заканчивает выбор строк. */
function BackLayer({ onClose }: { onClose: () => void }) {
  useBackLayer(onClose);
  return null;
}

const CardChips = ({ sections, current, onPick }: CardTabsBar) => (
  <Chips label={tr("m.card_sections")} items={[{ key: "", label: tr("m.main_data") }, ...sections.map((s) => ({ key: s, label: s }))]} current={current ?? ""} onPick={(k) => onPick(k || null)} />
);

/** «Настройки»: карточки вкладки — списком, выбранная — своей страницей со своим адресом: `?item=<роль>&card=<карточка>`. */
function useSettingsPager(hash: string, section: Section, onName: (name: string | null) => void): SettingsPager | null {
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
      onName,
    };
  }, [hash, section, onName]);
}

function Body({ hash, section, session, me, onLock, onNumbers, onMe, onUnlink }: { hash: string; section: Section; session: string; me: Me; onLock: (reason: string | null) => void; onNumbers: (n: NumberSettings) => void; onMe: (p: Partial<Me>) => void; onUnlink: () => void }) {
  const company = me.permissions.includes("settings.company");
  const roles = me.permissions.includes("settings.roles");
  if (hash.startsWith(LOOK_HASH)) return <LookPage company={company} roles={roles} menuMode="hidden" onMenuMode={() => undefined} store={{ session, name: me.store_name, logoId: me.store_logo, onStore: onMe }} />;
  if (hash.startsWith(NOTIFY_SETTINGS_HASH)) return <NotifySettingsPage session={session} company={company} roles={roles} onLock={onLock} />;
  if (hash.startsWith(ASSISTANT_SETTINGS_HASH) && me.permissions.includes("settings.assistant")) return <AssistantSettingsPage session={session} company={company} roles={roles} onLock={onLock} />;
  switch (section) {
    case "stock":
      return <StockSection session={session} me={me} onLock={onLock} />;
    case "sales":
      return <SalesSection session={session} me={me} hash={hash} onLock={onLock} />;
    case "partners":
      return <PartnersSection session={session} me={me} hash={hash} onLock={onLock} />;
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
