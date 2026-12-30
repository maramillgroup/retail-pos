import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AppFrame,
  onPrintFailure,
  osNotify,
  ConfirmDialog,
  DEFAULT_NUMBERS,
  EmptyState,
  LeaveGuardHost,
  NumbersContext,
  Sidebar,
  LinkDot,
  NotifyBell,
  NotifyBanner,
  NotifyCenter,
  type NotifySection,
  Toast,
  TopBar,
  DutyIcon,
  hasUnsaved,
  isValidGtin,
  openSupportChat,
  setCurrencySign,
  setSupportMenu,
  todayIso,
  useScanner,
  type Crumb,
  usePageForm,
  type NumberSettings,
  type SidebarItem,
  type StoreMenuItem,
  KitShowcase,
} from "@retail/ui-kit";
import { DutyButton, closeTillHref } from "../modules/duty/DutyButton";
import { CHANGED_EVENT, RequestError, api, type Me, type NotificationList, type NotificationView } from "../api/client";
import { useLink, useReconnect } from "../api/link";
import { SettingsSection } from "../modules/settings/SettingsSection";
import { openDraftOf } from "../modules/stock/drafts";
import { PosSection } from "../modules/pos/PosSection";
import { MoneySection } from "../modules/money/MoneySection";
import { SalesSection } from "../modules/sales/SalesSection";
import { StaffSection } from "../modules/staff/StaffSection";
import { NotifyLog } from "../modules/notify/NotifyLog";
import { NEWS_EVENT, NEWS_LIMIT, NOTIFY_LOG_HASH, NOTIFY_SETTINGS_HASH, keepRead, newNews, objectHref, osNotifier, staysInTill, tillQueue, toItem } from "../modules/notify/notify";
import { NotifySettingsPage } from "../modules/notify/NotifySettingsPage";
import { SaveNoteHost } from "../modules/settings/saveNote";
import { SettingsAccess } from "../modules/settings/tabs";
import { NOTICE_EVENT } from "./notice";
import { UnsentAsk } from "./UnsentAsk";
import { chime } from "./chime";
import { LOOK_HASH, LookPage } from "../modules/settings/LookPage";
import { AnalyticsSection } from "../modules/analytics/AnalyticsSection";
import { Home } from "../modules/analytics/Home";
import { StockSection } from "../modules/stock/StockSection";
import { movedHash } from "../modules/partners/links";
import { PartnersSection } from "../modules/partners/PartnersSection";
import type { Section } from "../api/generated/Section";
import { CrumbsProvider, withPage } from "./crumbs";
import { ActorContext } from "./security";
import { GlobalSearch } from "./GlobalSearch";
import { goBack, isNativeNav, setHashQuietly, useNavButtons } from "./nav";
import type { LockKind } from "./LockScreen";
import { ProfilePanel } from "./Profile";
import { ProgramUpdate } from "./ProgramUpdate";
import { journal, journalText } from "./journal";
import { applyLook, defaultMenuMode, detectPlatform, effectiveMenuMode, nextMenuMode, prefs, type MenuMode } from "./prefs";
import { AssistantSection } from "../modules/assistant/AssistantSection";
import { AssistantSettingsPage, ASSISTANT_SETTINGS_HASH } from "../modules/assistant/AssistantSettingsPage";
import { rememberScreen } from "../modules/assistant/Tickets";
import { keepScroll } from "./keepScroll";
import { isPlaceLabel, noBarcodeText, placeOfLabel, scanOpensCard } from "./scan";
import { listHref } from "./searchModel";
import { SECTION_PLAN, defaultSection, sectionFromHash } from "./sections";
import { tr } from "../i18n";

/**
 * Каркас окна (ТЗ 8.1, макеты TopBar и Sidebar): верхняя полоса с путём, общим поиском и меню магазина,
 * меню слева по правам, рабочая область. Путь задаёт открытый экран (`useCrumbs`).
 */
const KIT_HASH = "#/kit";

/** Прежний адрес покупателей и поставщиков (закладка, ссылка, «Назад») — тем же экраном в «Контрагентах» (ADR-0143). */
function renameMoved() {
  const to = movedHash(window.location.hash);
  if (to) setHashQuietly(to);
}

export function Shell({ me, session, onLock, onUnlink, onSecurity, onStore, storeLogo }: { me: Me; storeLogo: string | null; onStore: (p: Partial<Pick<Me, "store_name" | "store_logo" | "store_look">>) => void; session: string; onLock: (reason: string | null, why?: LockKind) => void; onUnlink: () => void; onSecurity: (s: Me["security"]) => void }) {
  // До первого списка: виды и фильтры списков — этого сотрудника, с сервера (замечание 73 к b1.2). Список
  // открывается уже в своём виде — без мигания порядка столбцов (замечание 21).
  prefs.setUser(me.user_id, session);
  const [prefsReady, setPrefsReady] = useState(false);
  // «Числа и округление» магазина — для общего числового поля на всех экранах (ADR-0033).
  const [numbers, setNumbers] = useState<NumberSettings>(DEFAULT_NUMBERS);
  useEffect(() => {
    void api
      .numbers(session)
      .then(setNumbers)
      .catch(() => undefined);
    // Знак валюты — из пакета страны магазина (замечание 64 к b1.6), не вписан в экраны.
    void api
      .company(session)
      .then((c) => setCurrencySign(c.region.currency_sign))
      .catch(() => undefined);
  }, [session]);
  useEffect(() => {
    let live = true;
    const done = () => live && setPrefsReady(true);
    // Нет связи — открываемся с копией на компьютере, не дольше 3 с ожидания.
    const t = window.setTimeout(done, 3000);
    void prefs
      .loadMine()
      .catch(() => undefined)
      .finally(() => {
        window.clearTimeout(t);
        // Тема и масштаб сотрудника — «Мой профиль › Внешний вид» (§8.2).
        applyLook(prefs.theme(), prefs.scale());
        done();
      });
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [me.user_id, session]);
  const allowed = useMemo(() => me.menu.map((m) => m.section), [me.menu]);
  const titles = useMemo(() => new Map(me.menu.map((m) => [m.section, m.title])), [me]);
  useState(renameMoved);
  const [section, setSection] = useState<Section | null>(() => sectionFromHash(window.location.hash, allowed) ?? defaultSection(allowed));
  const [chosenMenu, setMenuMode] = useState<MenuMode>(() => prefs.menuMode() ?? defaultMenuMode(window.innerWidth));
  const [width, setWidth] = useState(() => window.innerWidth);
  const menuMode = effectiveMenuMode(chosenMenu, width);
  const [crumbs, setCrumbs] = useState<Crumb[] | null>(null);

  // Пока пользователь сам не выбрал режим меню, он следует ширине окна (8.5).
  useEffect(() => {
    const onResize = () => {
      setWidth(window.innerWidth);
      if (prefs.menuMode() === null) setMenuMode(defaultMenuMode(window.innerWidth));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const [peek, setPeek] = useState(false);
  const justToggled = useRef(false);
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => setToast((e as CustomEvent<string>).detail);
    window.addEventListener(NOTICE_EVENT, on);
    return () => window.removeEventListener(NOTICE_EVENT, on);
  }, []);
  // Витрина ui-kit — только владельцу и только по адресу #/kit: в меню магазина её нет (замечания 351, 359).
  const [kit, setKit] = useState(() => window.location.hash === KIT_HASH);
  // Экраны вне меню: журнал уведомлений, смена (переход из уведомления; ADR-0046).
  const [hash, setHash] = useState(() => window.location.hash);

  useEffect(() => {
    const onHash = () => {
      renameMoved();
      setKit(window.location.hash === KIT_HASH);
      setHash(window.location.hash);
      setSection(sectionFromHash(window.location.hash, allowed) ?? defaultSection(allowed));
      // Выбрали пункт выехавшего меню — переход, меню закрывается (замечание 37 к b1.6).
      setPeek(false);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [allowed]);
  // Права роли изменили, пока сотрудник работает: раздел закрыли — открывается первый доступный (замечание 564).
  useEffect(() => setSection(sectionFromHash(window.location.hash, allowed) ?? defaultSection(allowed)), [allowed]);

  useEffect(() => {
    if ([NOTIFY_LOG_HASH, NOTIFY_SETTINGS_HASH, LOOK_HASH].some((h) => window.location.hash.startsWith(h))) return;
    if (section && sectionFromHash(window.location.hash, allowed) !== section) setHashQuietly(`#/${section}`);
  }, [section, allowed]);

  // Уже 760 px меню скрыто всегда — открывается кнопкой поверх затемнения (замечание 43 к b1.2).
  const narrow = width < 760;
  const [drawer, setDrawer] = useState(false);
  useEffect(() => {
    if (!narrow) setDrawer(false);
  }, [narrow]);
  useEffect(() => {
    if (!drawer) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setDrawer(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [drawer]);
  // Скрытое меню (и меню узкого окна) выезжает при наведении на значок меню слева вверху, без нажатия; пока мышь на
  // значке или на меню — открыто, увели — закрывается через полсекунды (замечание 37 к b1.6). У края окна — нет:
  // там на Mac выезжает Dock. Сразу после нажатия, пока курсор на значке, — не выезжает (замечание 2 к b1.5).
  const closeTimer = useRef<number | null>(null);
  const hoverMenu = (on: boolean) => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    closeTimer.current = null;
    if (on) {
      if (!justToggled.current && (narrow || menuMode === "hidden")) setPeek(true);
      return;
    }
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      // Мышь уже на меню или снова на значке — меню остаётся открытым.
      if (document.querySelector(".uk-sb__nav:hover, [data-menu-toggle]:hover")) return;
      setPeek(false);
    }, 500);
  };
  // Сразу после нажатия, пока курсор на значке, меню не выезжает; запрет снимает только движение мыши за пределами
  // значка — и в узком окне тоже: раньше там запрет оставался навсегда, и после одного нажатия меню открывалось только
  // кнопкой (замечания 37, 315). Сдвиг вёрстки даёт «уход» и «приход» курсора без движения — он не в счёт: считается
  // только настоящее движение, дальше нескольких пикселей от первой точки. Пока запрет — у оболочки
  // `data-just-toggled`: по нему же выключено и раскрытие меню через CSS.
  const armHover = (from: { x: number; y: number } | null = null) => {
    justToggled.current = true;
    document.querySelector(".uk-shell")?.setAttribute("data-just-toggled", "");
    let origin = from;
    const off = (e: MouseEvent) => {
      if (!origin) {
        origin = { x: e.clientX, y: e.clientY };
        return;
      }
      if (Math.hypot(e.clientX - origin.x, e.clientY - origin.y) < 6) return;
      if ((e.target as Element | null)?.closest?.(".uk-topbar__ic[data-menu-toggle]")) return;
      justToggled.current = false;
      document.querySelector(".uk-shell")?.removeAttribute("data-just-toggled");
      window.removeEventListener("mousemove", off);
    };
    window.addEventListener("mousemove", off);
  };
  const mouse = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const on = (e: MouseEvent) => (mouse.current = { x: e.clientX, y: e.clientY });
    window.addEventListener("mousemove", on, true);
    return () => window.removeEventListener("mousemove", on, true);
  }, []);
  // Окно сузили или вышли из кассы, а мышь стоит на месте значка меню или самого меню: оно само не выезжает, ждёт
  // настоящего движения (замечание 384). Мышь в другом месте — наведение работает сразу.
  const inPos = section === "pos";
  const before = useRef({ narrow, inPos });
  useLayoutEffect(() => {
    const was = before.current;
    before.current = { narrow, inPos };
    const narrowed = narrow && !was.narrow;
    if (!narrowed && !(was.inPos && !inPos)) return;
    setPeek(false);
    // До замеров: они уже запускают анимацию.
    const shell = document.querySelector(".uk-shell");
    if (narrowed) shell?.setAttribute("data-no-slide", "");
    const at = mouse.current;
    const on = (sel: string) => {
      const r = document.querySelector(sel)?.getBoundingClientRect();
      return Boolean(at && r && at.x <= r.width + Math.max(r.left, 0) && at.y >= r.top && at.y <= r.bottom);
    };
    if (on("[data-menu-toggle]") || on(".uk-sb__nav")) armHover(at);
    if (!narrowed) return;
    const t = window.setTimeout(() => shell?.removeAttribute("data-no-slide"), 100);
    return () => {
      window.clearTimeout(t);
      shell?.removeAttribute("data-no-slide");
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [narrow, inPos]);
  const toggleMenu = () => {
    if (narrow) {
      // Открыто наведением — нажатие закрепляет; закреплено — закрывает.
      setDrawer(!drawer);
      setPeek(false);
      armHover();
      return;
    }
    // Кнопка меню переключает по кругу «полное → значки → скрытое» (§8.1).
    const m = nextMenuMode(menuMode);
    setPeek(false);
    armHover();
    setMenuMode(m);
    prefs.saveMenuMode(m);
  };

  const [unknownCode, setUnknownCode] = useState<string | null>(null);
  const [profile, setProfile] = useState(false);
  const nav = useNavButtons();
  // Документ открыт страницей поверх списка: он — последний в пути, «Назад» возвращает к списку (ADR-0088).
  const pageForm = usePageForm();
  // Нет связи (§8.6; замечания 141–143 к b1.6): плашка на всех экранах, данные остаются; связь вернулась — экран
  // загружается заново сам, если не открыта панель или окно с введёнными данными.
  const link = useLink();
  // Нет связи: признак у корня окна (серые кнопки изменений во всём окне, в панелях и окнах тоже); нажатие на них
  // не проходит (замечание 194).
  useEffect(() => {
    const root = document.documentElement;
    // Сервер на ПК (ADR-0044 п. 1): без связи с сервером учёта работа продолжается — ничего не блокируется.
    if (!link.offline || link.local) {
      delete root.dataset.offline;
      return;
    }
    root.dataset.offline = "true";
    const block = (e: MouseEvent) => {
      const t = (e.target as Element | null)?.closest?.(".uk-tb--primary, .uk-tb--text, .uk-btn--primary, .uk-btn--danger, .uk-plusmenu__item, [data-changes]");
      if (!t) return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener("click", block, true);
    return () => {
      document.removeEventListener("click", block, true);
      delete root.dataset.offline;
    };
  }, [link.offline, link.local]);
  // Короткие уведомления при потере и возврате связи — без плашки поверх страницы (ТЗ §3.3, ADR-0043 п. 1).
  const wasOffline = useRef(link.offline);
  useEffect(() => {
    if (wasOffline.current === link.offline) return;
    wasOffline.current = link.offline;
    setToast(
      link.offline
        ? link.local
          ? tr(link.serverOld ? "app.server_old" : "app.offline_data_will_sync")
          : tr("app.offline_data_stays")
        : tr("app.link_restored"),
    );
  }, [link.offline, link.local, link.serverOld]);
  // Работа без связи не запустилась (ADR-0074): владельцу и управляющему — уведомление, с одного компьютера раз в сутки.
  useEffect(() => {
    if (!link.localFailed || !prefs.localFailureDue()) return;
    void api
      .clientNotify(session, "system.pc_server", tr("app.local_failed"), tr("app.local_failed_sub"))
      .then(() => prefs.saveLocalFailure())
      .catch(() => undefined);
  }, [link.localFailed, session]);
  const [epoch, setEpoch] = useState(0);
  // Связь вернулась — экран загружается заново, но остаётся на том же месте прокрутки; несохранённое не теряется
  // (замечание 512). Раскрытая строка «Настроек» не закрывается: они перечитывают данные сами (`useSetting`).
  useReconnect(
    useCallback(() => {
      // Касса спрашивает сервер сама: набранный чек остаётся на экране, а не уходит в «Отложенные» (замечание 1101).
      if (window.location.hash.startsWith("#/pos")) return;
      // Выбранный файл Excel и его строки тоже остаются (замечание 1149).
      if (document.querySelector('[aria-modal="true"], .uk-imp-steps') || document.querySelector(".uk-nset-ev__set") || hasUnsaved()) return;
      keepScroll();
      setEpoch((n) => n + 1);
    }, []),
  );
  const unknownOpen = useRef(false);
  unknownOpen.current = unknownCode !== null;
  // Скан штрихкода товара открывает его карточку (ТЗ 8.8, ADR-0027 п. 6). Пока открыто окно (подтверждение PIN
  // или бейджем, панель) — скан ему, а не карточке. Ввод в поля сканом не считается (useScanner).
  useScanner(
    (code) => {
      // Следующий скан закрывает «Штрихкод не найден» и сразу отрабатывается (замечание 116 к b1.6).
      setUnknownCode(null);
      // Код с ошибкой контрольной цифры — не искать и не предлагать создать товар (замечание 115 к b1.6).
      const bad = /^\d+$/.test(code) && [8, 12, 13, 14].includes(code.length) && !isValidGtin(code);
      if (bad) {
        setToast(tr("kit.barcode_checksum_error"));
        return;
      }
      void api
      .barcode(session, code)
      .then((b) => {
        window.location.hash = `#/stock/products/${b.product_id}?sku=${b.sku_id}`;
      })
      .catch((e: unknown) => {
        if (e instanceof RequestError && e.status === 401) onLock(null);
        // Товара с таким кодом нет, а это метка места — открыть место, а не заводить товар (замечания 473, 474).
        // На списке товаров — показать товары с этого места (замечание 821).
        else if (e instanceof RequestError && e.status === 404 && isPlaceLabel(code)) {
          if (/^#\/stock\/products(\?|$)/.test(window.location.hash)) window.location.hash = listHref("products", placeOfLabel(code));
          else if (["stock.receipt.draft", "stock.receipt.post", "stock.places.manage"].some((p) => me.permissions.includes(p))) window.location.hash = listHref("places", placeOfLabel(code));
          else setToast(noBarcodeText(code, ""));
        }
        // Неизвестный код — «Создать товар с этим кодом», если можно заводить приход (замечание 50 к b1.2).
        // Коды «2…» из 13 цифр выдаёт сама программа — товар с таким кодом не создаётся (замечание 115 к b1.6).
        else if (e instanceof RequestError && e.status === 404 && me.permissions.includes("stock.receipt.draft") && !/^2\d{12}$/.test(code)) setUnknownCode(code);
        else setToast(e instanceof RequestError && e.status === 404 ? tr("app.barcode_not_found_check_label", { code }) : tr("app.find_by_barcode_failed"));
      });
    },
    true,
    (code) =>
      scanOpensCard(window.location.hash, code) &&
      me.permissions.includes("stock.products.view") &&
      // Открыто только «Штрихкод не найден» — скан ему не мешает.
      document.querySelectorAll('[aria-modal="true"]').length <= (unknownOpen.current ? 1 : 0),
  );

  const createWithCode = async (code: string) => {
    setUnknownCode(null);
    try {
      const id =
        (await openDraftOf(session, "receipts", me.user_id)) ??
        (await api.createDocument(session, "receipts", { version: null, doc_date: todayIso(), supplier_id: null, supplier_doc_no: null, supplier_doc_date: null, reason_id: null, comment: null, lines: [] })).id;
      window.location.hash = `#/stock/receipts/${id}?code=${encodeURIComponent(code)}`;
    } catch (e) {
      setToast(e instanceof RequestError ? e.message : tr("common.receipt_open_failed"));
    }
  };

  const clearToast = useCallback(() => setToast(null), []);
  // Уведомления (ADR-0046): счётчик непрочитанных раз в 20 с; центр уведомлений — по колокольчику.
  const [unread, setUnread] = useState(0);
  // Касса: свой счётчик и очередь новых уведомлений — только о текущей работе (ADR-0084).
  const [tillUnread, setTillUnread] = useState(0);
  const [tillNews, setTillNews] = useState<NotificationView[]>([]);
  const inTill = useRef(false);
  inTill.current = section === "pos";
  useEffect(() => {
    if (section !== "pos") setTillNews([]);
  }, [section]);
  const [ntOpen, setNtOpen] = useState(false);
  // Открыт список уведомлений — новое появляется в нём, строка поверх не нужна (замечание 1203).
  const listOpen = useRef(false);
  listOpen.current = ntOpen || hash.startsWith(NOTIFY_LOG_HASH);
  const closeCenter = useCallback(() => setNtOpen(false), []);
  const [ntTab, setNtTab] = useState<"unread" | "all">("unread");
  const [ntSection, setNtSection] = useState<NotifySection | null>(null);
  const [ntList, setNtList] = useState<NotificationList | null>(null);
  const [ntTick, setNtTick] = useState(0);
  // Нажатые уведомления без объекта: в открытом центре остаются прочитанными (замечание 398).
  const ntKept = useRef(new Set<string>());
  useEffect(() => ntKept.current.clear(), [ntOpen, ntTab, ntSection]);
  const refreshNotify = useCallback(() => setNtTick((t) => t + 1), []);
  // Строка нового уведомления (задача 2): новые непрочитанные с прошлой проверки; при входе — без строки.
  const seen = useRef(new Set<string>());
  const lastNews = useRef<NotificationView[] | null>(null);
  const who = useRef(session);
  who.current = session;
  const osNews = useRef(osNotifier(osNotify, (text) => journal("notify", text)));
  const [fresh, setFresh] = useState<{ list: NotificationList; more: number } | null>(null);
  // Строка появилась на прежнем экране, а потом открыли журнал или центр: она уже в них (замечание 1203).
  useEffect(() => {
    if (ntOpen || hash.startsWith(NOTIFY_LOG_HASH)) setFresh(null);
  }, [ntOpen, hash]);
  // «Принтер не отвечает» — всем ролям; один принтер — не чаще раза в 10 минут.
  useEffect(() => {
    const last = new Map<string, number>();
    onPrintFailure((printer, message) => {
      const key = printer ?? "";
      const now = Date.now();
      if ((last.get(key) ?? 0) > now - 600_000) return;
      last.set(key, now);
      void api.clientNotify(session, "system.printer", printer ? tr("app.printer_named_not_responding", { printer }) : tr("app.printer_not_responding"), message).catch(() => undefined);
    });
    return () => onPrintFailure(null);
  }, [session]);
  useEffect(() => {
    let live = true;
    const load = () =>
      void api
        .notifications(session, { news: true, limit: NEWS_LIMIT })
        .then((r) => {
          if (!live) return;
          setUnread(r.unread);
          setTillUnread(r.unread_till);
          const added = newNews(r.items, lastNews.current, seen.current);
          lastNews.current = r.items;
          for (const n of r.items) seen.current.add(n.id);
          if (added.length > 0) window.dispatchEvent(new Event(NEWS_EVENT));
          if (r.sound && added.some((n) => (inTill.current ? n.till : n.in_app))) chime();
          // Сотрудник не в программе — системное уведомление Windows / macOS, если категория выбрана в «Моих
          // устройствах»; остальное — строкой. Заказы ждут в полосе кассы и после системного уведомления.
          void osNews.current(added, r.items).then((left) => {
            // Пока система отвечала, могли перейти на другой экран — строка всё равно нужна; другому сотруднику — нет.
            if (who.current !== session) return;
            const waits = added.filter(staysInTill);
            if (inTill.current) setTillNews((q) => tillQueue(q, [...waits, ...left.filter((n) => !staysInTill(n))], r.items, r.items.length >= NEWS_LIMIT));
            const shown = left.filter((n) => n.in_app);
            if (!inTill.current && !listOpen.current && shown.length > 0) setFresh({ list: { ...r, items: shown }, more: shown.length - 1 });
          });
        })
        .catch(() => undefined);
    load();
    const t = window.setInterval(load, 20_000);
    return () => {
      live = false;
      window.clearInterval(t);
    };
    // Переход между экранами — сразу свежий счётчик.
  }, [session, ntTick, hash]);
  // Провели операцию — проверить через 3 с: сервер создаёт уведомления по своей очереди событий.
  useEffect(() => {
    let t: number | undefined;
    const on = () => {
      window.clearTimeout(t);
      t = window.setTimeout(refreshNotify, 3000);
    };
    window.addEventListener(CHANGED_EVENT, on);
    return () => {
      window.removeEventListener(CHANGED_EVENT, on);
      window.clearTimeout(t);
    };
  }, [refreshNotify]);
  useEffect(() => {
    if (!ntOpen) return;
    let live = true;
    const load = () =>
      void api
        .notifications(session, { unread: ntTab === "unread", section: ntSection, limit: 50 })
        .then((r) => {
          if (!live) return;
          setNtList((old) => ({ ...r, items: keepRead(r.items, old?.items ?? [], ntKept.current) }));
          setUnread(r.unread);
        })
        .catch(() => undefined);
    load();
    window.addEventListener(NEWS_EVENT, load);
    return () => {
      live = false;
      window.removeEventListener(NEWS_EVENT, load);
    };
  }, [ntOpen, ntTab, ntSection, session, ntTick]);
  // «Технические данные» обращения — экран, с которого пришли в «Помощника» (макет Tickets): только название раздела.
  useEffect(() => {
    if (section && section !== "assistant") rememberScreen(titles.get(section) ?? "");
  });
  const setScreenCrumbs = useCallback((c: Crumb[] | null) => setCrumbs(c), []);

  // «Справка» (замечания 31, 74 к b1.2): журнал — на наш сервер, чат — WhatsApp поддержки, если номер задан на сервере.
  const [supportPhone, setSupportPhone] = useState<string | null>(null);
  useEffect(() => {
    const device = prefs.deviceToken();
    if (device)
      void api
        .supportInfo(device)
        .then((i) => {
          setSupportPhone(i.whatsapp);
          void setSupportMenu(Boolean(i.whatsapp));
        })
        .catch(() => undefined);
  }, []);
  // Перед отправкой — окно: что уходит и чего в журнале нет (замечание 35 к b1.3).
  const [askJournal, setAskJournal] = useState(false);
  const sendJournal = async () => {
    const device = prefs.deviceToken();
    if (!device) return;
    try {
      await api.sendJournal(device, { app_version: __APP_VERSION__, platform: detectPlatform(navigator.userAgent), body: await journalText() });
      setToast(tr("app.journal_sent"));
    } catch (e) {
      setToast(e instanceof RequestError ? tr("app.journal_not_sent_reason", { message: e.message }) : tr("app.journal_not_sent"));
    }
  };

  // «Справка» в меню macOS (src-tauri/src/app_window.rs) вызывает окно: журнал и чат поддержки (замечание 31 к b1.2).
  useEffect(() => {
    const w = window as unknown as { __retailMenu?: (id: string) => void };
    w.__retailMenu = (id) => {
      if (id === "send-log") setAskJournal(true);
      else if (id === "support") {
        if (supportPhone) void openSupportChat(supportPhone).catch(() => setToast(tr("app.write_whatsapp", { supportPhone })));
        else setToast(tr("app.support_phone_missing"));
      }
    };
    return () => {
      delete w.__retailMenu;
    };
  });

  // ⌘F / Ctrl F — курсор в поиск экрана; ⌘R / Ctrl R / F5 не перезагружают окно: несохранённое и вход не теряются
  // (замечание 32 к b1.2). Масштаб ⌘+ / ⌘− — средствами окна (zoomHotkeysEnabled).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      // ⌘R / F5 окно не перезагружают, без сообщения (замечание 66 к b1.6). ⌘F — по клавише, а не по букве:
      // так же и в русской раскладке.
      if ((mod && e.code === "KeyR") || e.key === "F5") {
        e.preventDefault();
      } else if (mod && e.code === "KeyF") {
        const box = document.querySelector<HTMLInputElement>('[aria-modal="true"] input[type="search"], .uk-frame__main input[type="search"]');
        if (box) {
          e.preventDefault();
          box.focus();
          box.select();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const items: SidebarItem[] = allowed.filter((s) => s !== "pos").map((s) => ({ key: s, label: titles.get(s) ?? s, href: `#/${s}`, icon: s }));
  // Навигация как в Safari и Finder (замечание 202): ⌘[ / ⌘] — назад / вперёд, ⌘1…⌘8 — разделы меню по порядку;
  // на Windows — Alt+← / Alt+→ и боковые кнопки мыши; свайп двумя пальцами по тачпаду — назад / вперёд.
  const navItems = useRef(items);
  navItems.current = items;
  useEffect(() => {
    const mac = detectPlatform(navigator.userAgent) === "macos";
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
    const onKey = (e: KeyboardEvent) => {
      // Delete и Backspace вне поля ввода никогда не «Назад» — ни в программе, ни в окне системы (ADR-0043, замечание 328).
      if ((e.key === "Backspace" || e.key === "Delete") && !typing(e.target)) {
        e.preventDefault();
        return;
      }
      if (e.defaultPrevented) return;
      const mod = mac ? e.metaKey : e.ctrlKey;
      if (mod && !e.shiftKey && !e.altKey && (e.code === "BracketLeft" || e.code === "BracketRight")) {
        e.preventDefault();
        if (e.code === "BracketLeft") goBack();
        else window.history.forward();
      } else if (mod && !e.shiftKey && !e.altKey && /^Digit[1-8]$/.test(e.code)) {
        const it = navItems.current[Number(e.code.slice(5)) - 1];
        if (!it) return;
        e.preventDefault();
        window.location.hash = it.href.replace(/^#/, "");
      } else if (!mac && isNativeNav(e)) {
        // И в поле ввода: иначе по этим клавишам переходит само окно — и на экраны прежнего сотрудника (замечание 1021).
        e.preventDefault();
        if (typing(e.target)) return;
        if (e.key === "ArrowLeft") goBack();
        else window.history.forward();
      }
    };
    // Боковые кнопки мыши: 3 — назад, 4 — вперёд.
    const onMouse = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) {
        e.preventDefault();
        if (e.button === 3) goBack();
        else window.history.forward();
      }
    };
    // Свайп двумя пальцами вбок — если под курсором нечего прокручивать вбок (таблица прокручивается сама).
    // Одно движение — один шаг (замечание 311): после шага жест «занят», пока идут события прокрутки (в том числе
    // инерция тачпада); новый шаг — только после паузы.
    let sum = 0;
    let last = 0;
    let busy = false;
    const scrollsSideways = (t: EventTarget | null) => {
      for (let el = t instanceof Element ? t : null; el; el = el.parentElement) {
        if (el.scrollWidth > el.clientWidth + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowX)) return true;
      }
      return false;
    };
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 2 || scrollsSideways(e.target)) return;
      const now = e.timeStamp;
      const pause = now - last > 300;
      last = now;
      if (busy && !pause) return;
      busy = false;
      if (pause) sum = 0;
      sum += e.deltaX;
      if (Math.abs(sum) < 160) return;
      busy = true;
      if (sum < 0) goBack();
      else window.history.forward();
      sum = 0;
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mouseup", onMouse);
    window.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mouseup", onMouse);
      window.removeEventListener("wheel", onWheel);
    };
  }, []);
  // Меню магазина — имя и роль, «Сменить сотрудника», «Мой профиль», «Заблокировать» и версия (замечания 62, 139 к b1.6):
  // «Отвязать» — в «Настройки › Конфиденциальность и безопасность › Устройства», журнал и поддержка — в «Справке» macOS.
  // На Windows и в браузере «Справки» нет — эти два пункта остаются здесь до «Помощника».
  const noHelpMenu = detectPlatform(navigator.userAgent) !== "macos";
  // «Мой профиль» — у всех: свой PIN-код и внешний вид (замечание 139 к b1.6).
  // Вышел сам — в историю; автоблокировка туда не пишется (ADR-0135).
  const leave = (kind: "lock" | "switch") => {
    api.left(session, kind);
    onLock(null, kind === "lock" ? "locked" : "switch");
  };
  const menu: StoreMenuItem[] = [
    // На личном компьютере менять некого (ADR-0107, ADR-0118).
    ...(me.own_device ? [] : [{ label: tr("app.change_user"), icon: "user" as const, main: true, onClick: () => leave("switch") }]),
    { label: tr("app.my_profile"), icon: "key", onClick: () => setProfile(true) },
    { label: tr("app.lock"), icon: "lock", onClick: () => leave("lock") },
    ...(noHelpMenu
      ? [
          { label: tr("app.send_journal"), icon: "file" as const, onClick: () => setAskJournal(true) },
          ...(supportPhone ? [{ label: tr("app.write_support"), icon: "whatsapp" as const, onClick: () => void openSupportChat(supportPhone).catch(() => setToast(tr("app.write_whatsapp", { supportPhone }))) }] : []),
        ]
      : []),
    // Версия — ТЗ 8.1, решение заказчика (ADR-0014): последней серой строкой.
    { label: tr("app.version", { _APPVERSION_: __APP_VERSION__ }), later: true },
  ];

  return (
    <div className="uk-shell" data-menu={menuMode} data-offline={link.offline ? "true" : undefined}>
      <AppFrame
        topbar={
          <TopBar
            crumbs={kit && me.is_owner ? [{ label: tr("app.kit_showcase") }] : withPage(crumbs ?? [{ label: section ? (titles.get(section) ?? "") : "" }], pageForm)}
            onToggleMenu={toggleMenu}
            // Скрытое меню выезжает при наведении на значок меню (§8.1; замечание 37 к b1.6: у края окна на Mac
            // выезжает Dock). Сразу после нажатия, пока курсор на значке, — не выезжает (замечание 2 к b1.5).
            onPeek={hoverMenu}
            onBack={() => (pageForm ? pageForm.exit() : goBack())}
            canBack={nav.canBack || pageForm !== null}
            canForward={nav.canForward}
            onForward={() => window.history.forward()}
            // Общий поиск — на всех экранах, кроме кассы (ТЗ §9.10, замечание 423).
            search={section === "pos" ? undefined : <GlobalSearch session={session} me={me} onOpen={closeCenter} onLock={onLock} />}
            storeLogo={storeLogo}
            userName={me.display_name}
            userLine={me.role_name}
            menu={menu}
            link={<LinkDot offline={link.offline} since={link.since} onlineOnly={link.localFailed} />}
            // Новая версия (ADR-0105) — тем, кто настраивает компанию и видит смену; в кассе — нет.
            update={
              section !== "pos" && ["settings.company", "pos.sell"].every((p) => me.permissions.includes(p)) ? <ProgramUpdate session={session} offline={link.offline} /> : undefined
            }
            // «На смене» (ADR-0128); в кассе значок — в её полосе.
            duty={
              section === "pos" ? undefined : (
                <DutyButton env={{ session, me, onLock }} icon={(p) => <DutyIcon {...p} />} onCloseTill={(name) => (window.location.hash = closeTillHref(name))} />
              )
            }
            // В кассе — свой колокольчик в её полосе (ADR-0084).
            bell={
              section === "pos" ? undefined : (
              <>
                <NotifyBell count={unread} open={ntOpen} onClick={() => setNtOpen((o) => !o)} />
                {ntOpen && (
                  <NotifyCenter
                    items={(ntList?.items ?? []).map((n) => toItem(n, ntList?.many_stores ?? false, undefined, me))}
                    unread={unread}
                    tab={ntTab}
                    onTab={setNtTab}
                    section={ntSection}
                    onSection={setNtSection}
                    loading={ntList === null}
                    onOpen={(item) => {
                      const n = ntList?.items.find((x) => x.id === item.id);
                      const href = n ? objectHref(n, me) : null;
                      if (href) setNtOpen(false);
                      else ntKept.current.add(item.id);
                      void api.readNotification(session, item.id).finally(refreshNotify);
                      if (href) window.location.hash = href;
                    }}
                    onReadAll={() => void api.readAllNotifications(session, ntSection).finally(refreshNotify)}
                    settingsHref={NOTIFY_SETTINGS_HASH}
                    logHref={NOTIFY_LOG_HASH}
                    onClose={() => setNtOpen(false)}
                  />
                )}
              </>
              )
            }
          />
        }
        notice={
          section !== "pos" && fresh && !ntOpen && fresh.list.items[0] && (
            <NotifyBanner
              item={toItem(fresh.list.items[0], fresh.list.many_stores, undefined, me)}
              more={fresh.more}
              onOpen={() => {
                const n = fresh.list.items[0];
                setFresh(null);
                if (!n) return;
                void api.readNotification(session, n.id).finally(refreshNotify);
                const href = objectHref(n, me);
                if (href) window.location.hash = href;
                else {
                  // Открывать нечего — центр уведомлений, где эта строка уже прочитана (замечание 398).
                  setNtTab("all");
                  setNtOpen(true);
                }
              }}
              onMore={() => {
                setFresh(null);
                setNtOpen(true);
              }}
              onClose={() => setFresh(null)}
            />
          )
        }
        sidebar={
          <Sidebar
            mode={menuMode}
            peek={peek}
            // Пока мышь на значке или на самом меню — меню открыто (замечание 37 к b1.6).
            onPeek={hoverMenu}
            drawer={narrow ? drawer || peek : undefined}
            onCloseDrawer={() => {
              setDrawer(false);
              setPeek(false);
              // Мышь стоит на выбранном пункте: без этого наведение держало бы меню открытым (замечание 815).
              armHover(mouse.current);
            }}
            rmkHref={allowed.includes("pos") ? "#/pos" : undefined}
            rmkActive={section === "pos"}
            posName={tr("pos.name")}
            posLabel={tr("pos.menu")}
            items={items}
            active={kit && me.is_owner ? null : section}
          />
        }
      >
        <NumbersContext.Provider value={numbers}>
        <ActorContext.Provider value={me}>
        <CrumbsProvider set={setScreenCrumbs}>
          <Fragment key={epoch}>
          {!prefsReady ? (
            <div className="uk-card" aria-busy="true" aria-label={tr("common.loading")} />
          ) : kit && me.is_owner ? (
            <KitShowcase />
          ) : hash.startsWith(LOOK_HASH) ? (
            <SettingsAccess.Provider value={me.permissions}>
              <LookPage
                company={me.permissions.includes("settings.company")}
                roles={me.permissions.includes("settings.roles")}
                menuMode={menuMode}
                onMenuMode={(m) => {
                  setMenuMode(m);
                  prefs.saveMenuMode(m);
                }}
                store={{ session, name: me.store_name, logoId: me.store_logo, onStore }}
              />
            </SettingsAccess.Provider>
          ) : hash.startsWith(NOTIFY_SETTINGS_HASH) ? (
            <SettingsAccess.Provider value={me.permissions}>
              <NotifySettingsPage
                session={session}
                company={me.permissions.includes("settings.company")}
                roles={me.permissions.includes("settings.roles")}
                onLock={onLock}
              />
            </SettingsAccess.Provider>
          ) : hash.startsWith(ASSISTANT_SETTINGS_HASH) && me.permissions.includes("settings.assistant") ? (
            <SettingsAccess.Provider value={me.permissions}>
              <AssistantSettingsPage
                session={session}
                company={me.permissions.includes("settings.company")}
                roles={me.permissions.includes("settings.roles")}
                onLock={onLock}
              />
            </SettingsAccess.Provider>
          ) : hash.startsWith(NOTIFY_LOG_HASH) ? (
            <NotifyLog session={session} onLock={onLock} onChanged={refreshNotify} />
          ) : section === "money" ? (
            <MoneySection session={session} storeName={me.store_name} hash={hash} permissions={me.permissions} onLock={onLock} />
          ) : section === "assistant" ? (
            <AssistantSection session={session} me={me} hash={hash} onLock={onLock} />
          ) : section === "sales" ? (
            <SalesSection session={session} me={me} hash={hash} onLock={onLock} />
          ) : section === "partners" ? (
            <PartnersSection session={session} me={me} hash={hash} onLock={onLock} />
          ) : section === "staff" ? (
            <StaffSection session={session} me={me} hash={hash} onLock={onLock} />
          ) : section === null ? (
            <EmptyState text={tr("app.no_sections")} />
          ) : section === "settings" ? (
            <SettingsSection session={session} permissions={me.permissions} owner={me.is_owner} onLock={onLock} onNumbers={setNumbers} onSecurity={onSecurity} onStore={onStore} onUnlink={onUnlink} storeName={me.store_name} />
          ) : section === "stock" ? (
            <StockSection session={session} me={me} onLock={onLock} />
          ) : section === "pos" ? (
            <PosSection
              session={session}
              me={me}
              onLock={onLock}
              onSwitch={() => leave("switch")}
              notes={{ unread: tillUnread, next: tillNews[0] ?? null, onClose: (id) => setTillNews((q) => q.filter((n) => n.id !== id)), onChanged: refreshNotify }}
            />
          ) : section === "home" ? (
            <Home session={session} permissions={me.permissions} tick={ntTick} unread={unread} onLock={onLock} onChanged={refreshNotify} />
          ) : section === "analytics" ? (
            <AnalyticsSection session={session} storeName={me.store_name} hash={hash} permissions={me.permissions} onLock={onLock} />
          ) : (
            <div className="uk-card">
              <EmptyState text={SECTION_PLAN[section]} />
            </div>
          )}
          </Fragment>
        </CrumbsProvider>
        </ActorContext.Provider>
        </NumbersContext.Provider>
      </AppFrame>

      {askJournal && (
        <ConfirmDialog
          title={tr("app.send_journal_question")}
          text={tr("app.send_journal_note")}
          okLabel={tr("app.send")}
          pin={false}
          danger={false}
          onConfirm={async () => {
            setAskJournal(false);
            await sendJournal();
          }}
          onClose={() => setAskJournal(false)}
        />
      )}
      {profile && (
        <ProfilePanel session={session} name={me.display_name} role={me.role_name} onClose={() => setProfile(false)} />
      )}
      <LeaveGuardHost />
      <UnsentAsk />
      <SaveNoteHost />
      {toast && <Toast message={toast} onDone={clearToast} />}
      {unknownCode && (
        // Вопрос — тем же окном подтверждения, что и везде (замечания 103, 246).
        <ConfirmDialog
          title={tr("app.barcode_not_found")}
          text={tr("app.unknown_barcode_text", { unknownCode })}
          okLabel={tr("app.create_product_with_code")}
          pin={false}
          danger={false}
          onConfirm={async () => createWithCode(unknownCode)}
          onClose={() => setUnknownCode(null)}
        />
      )}
    </div>
  );
}
