import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DEFAULT_NUMBERS, LeaveGuardHost, NumbersContext, PhoneContext, confirmLeave, hasUnsaved, isValidGtin, onPrintFailure, osNotify, setCurrencySign, useScanner, type NumberSettings } from "@retail/ui-kit";
import { CHANGED_EVENT, api, type Me, type NotificationView } from "@desktop/api/client";
import type { Section } from "@desktop/api/generated/Section";
import { useReconnect } from "@desktop/api/link";
import { journal } from "@desktop/app/journal";
import { NOTICE_EVENT } from "@desktop/app/notice";
import { UnsentAsk } from "@desktop/app/UnsentAsk";
import { applyLook, prefs } from "@desktop/app/prefs";
import { ActorContext } from "@desktop/app/security";
import { scanOpensCard } from "@desktop/app/scan";
import { chime } from "@desktop/app/chime";
import { NEWS_EVENT, NEWS_LIMIT, newNews, osNotifier } from "@desktop/modules/notify/notify";
import { pushAllowed, renewPush } from "@desktop/modules/notify/push";
import { SaveNoteHost } from "@desktop/modules/settings/saveNote";
import { useUnits } from "@desktop/modules/stock/inventory/text";
import { tr } from "../i18n";
import { BarButton, FootSlot } from "../ui/Bar";
import { Loading } from "../ui/parts";
import { EnvContext, type Env } from "./env";
import { phoneKit } from "./kit";
import { go, goRoot, parseRoute, replaceRoot, useHash } from "./nav";
import { ASK_SECTION, OPEN_SECTION, noteHref, onPushTap, pushTarget } from "./push";
import { Screen } from "./Screen";
import { placeToasts } from "./toasts";
import { AnswerSheet } from "../home/AnswerSheet";

/** Окна поверх экрана — в телефонном виде, откуда бы их ни открыли. */
const KIT = phoneKit(null);

export interface ShellProps {
  me: Me;
  session: string;
  /** Закрыт экраном входа, но не убран: набранное ждёт (ADR-0139). */
  covered: boolean;
  onLock: (reason: string | null) => void;
  /** «Сменить сотрудника»: с возвратом, если передумали. */
  onChange: () => void;
  onUnlink: () => void;
  onMe: (p: Partial<Me>) => void;
  /** Лист поверх экрана: предложение включить Face ID. */
  children?: ReactNode;
}

/** Каркас: экран по адресу, внизу — меню из пяти кнопок или действия экрана (ADR-0127), уведомления и сообщения. */
export function Shell({ me, session, covered, onLock, onChange, onUnlink, onMe, children }: ShellProps) {
  // До первого списка: фильтры и порядок строк — этого сотрудника.
  prefs.setUser(me.user_id, session);
  const [ready, setReady] = useState(false);
  const [numbers, setNumbers] = useState<NumberSettings>(DEFAULT_NUMBERS);
  const [toast, setToast] = useState<string | null>(null);
  const [foot, setFoot] = useState<HTMLElement | null>(null);
  const [epoch, setEpoch] = useState(0);
  const units = useUnits(session);
  const hash = useHash();
  const route = useMemo(() => parseRoute(hash), [hash]);
  const allowed = useMemo(() => me.menu.map((m) => m.section), [me.menu]);

  useEffect(() => {
    let live = true;
    const done = () => {
      if (!live) return;
      applyLook(prefs.theme(), 100 as never);
      setReady(true);
    };
    const t = window.setTimeout(done, 3000);
    void prefs
      .loadMine()
      .catch(() => undefined)
      .finally(() => {
        window.clearTimeout(t);
        done();
      });
    void api
      .numbers(session)
      .then(setNumbers)
      .catch(() => undefined);
    void api
      .company(session)
      .then((c) => setCurrencySign(c.region.currency_sign))
      .catch(() => undefined);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [session]);

  const say = useCallback((text: string) => setToast(text), []);
  useEffect(() => placeToasts(), []);
  useEffect(() => {
    if (toast === null) return;
    const t = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    const on = (e: Event) => say((e as CustomEvent<string>).detail);
    window.addEventListener(NOTICE_EVENT, on);
    return () => window.removeEventListener(NOTICE_EVENT, on);
  }, [say]);
  // Связь вернулась — экран перечитывает данные; открытый лист с вводом не закрывается.
  useReconnect(
    useCallback(() => {
      // Набранный чек остаётся на экране: касса сама спрашивает сервер. Документ по шагам — тоже: он открывался бы снова
      // на первом шаге, а пустой черновик удалился бы, как при уходе с него (замечание 1139). Загрузка из Excel — тоже:
      // выбранный файл и его строки пропали бы (замечание 1149).
      if (document.querySelector('[aria-modal="true"], .m-steps, .uk-imp-steps') || window.location.hash.startsWith("#/pos") || hasUnsaved()) return;
      setEpoch((n) => n + 1);
    }, []),
  );
  useEffect(() => {
    onPrintFailure((printer, message) => void api.clientNotify(session, "system.printer", printer ? tr("app.printer_named_not_responding", { printer }) : tr("app.printer_not_responding"), message).catch(() => undefined));
    return () => onPrintFailure(null);
  }, [session]);

  const [win, setWindow] = useState<((close: () => void) => ReactNode) | null>(null);
  // Ушли на другой экран — окно прежнего экрана не остаётся поверх.
  useEffect(() => {
    setWindow(null);
  }, [hash]);
  const env = useMemo<Env>(() => ({ session, me, onLock, onSwitch: () => confirmLeave(() => (api.left(session, "switch"), onChange())), toast: say, can: (p) => me.permissions.includes(p), show: (w) => setWindow(() => w), units }), [session, me, onLock, onChange, say, units]);

  // Уведомления: число непрочитанных раз в 20 с и строка нового поверх экрана.
  const [unread, setUnread] = useState(0);
  const [fresh, setFresh] = useState<NotificationView | null>(null);
  const seen = useRef(new Set<string>());
  const last = useRef<NotificationView[] | null>(null);
  const os = useRef(osNotifier(osNotify, (text) => journal("notify", text)));
  const hidden = useRef(covered);
  hidden.current = covered;
  const refreshNews = useCallback(() => {
    // Под экраном входа новое не показывается и не считается увиденным: о нём говорит система.
    if (hidden.current) return;
    // Программа на экране — о новом говорит она, система молчит (замечание 1117). Свёрнута — говорит система.
    const open = document.visibilityState === "visible";
    void api
      .notifications(session, { news: true, open, limit: NEWS_LIMIT })
      .then((r) => {
        if (document.visibilityState !== "visible") return;
        setUnread(r.unread);
        const added = newNews(r.items, last.current, seen.current);
        last.current = r.items;
        for (const n of r.items) seen.current.add(n.id);
        const inTill = window.location.hash.startsWith("#/pos");
        const shown = added.filter((n) => (inTill ? n.till : n.in_app));
        if (added.length > 0) window.dispatchEvent(new Event(NEWS_EVENT));
        // Открыт список уведомлений — новое появляется в нём, строка поверх не нужна (замечание 1203).
        if (shown.length > 0 && !window.location.hash.startsWith("#/notifications")) setFresh(shown[0]);
        if (shown.length > 0 && r.sound) chime();
        if (shown.length > 0 && pushAllowed()) void api.pushShown(session, { ids: shown.map((n) => n.id), closed: false }).catch(() => undefined);
        void os.current(added, r.items);
      })
      .catch(() => undefined);
  }, [session]);
  useEffect(() => refreshNews(), [refreshNews, hash, covered]);
  useEffect(() => {
    let soon: number | undefined;
    const on = () => {
      window.clearTimeout(soon);
      // Уведомление о своей операции сервер создаёт не сразу.
      soon = window.setTimeout(refreshNews, 3000);
    };
    const t = window.setInterval(refreshNews, 20_000);
    window.addEventListener(CHANGED_EVENT, on);
    const seen = () => {
      if (document.visibilityState === "visible") refreshNews();
      else if (pushAllowed()) void api.pushShown(session, { ids: [], closed: true }).catch(() => undefined);
    };
    document.addEventListener("visibilitychange", seen);
    return () => {
      document.removeEventListener("visibilitychange", seen);
      window.clearInterval(t);
      window.clearTimeout(soon);
      window.removeEventListener(CHANGED_EVENT, on);
    };
  }, [refreshNews, session]);
  useEffect(() => {
    if (!fresh) return;
    // Пока открыто окно или набирают в поле, уведомление ждёт (`style.css`) — отсчёт идёт, только когда его видно.
    let shown = 0;
    const t = window.setInterval(() => {
      if (document.querySelector(".m-toast[data-news]")?.getClientRects().length && ++shown >= 5) setFresh(null);
    }, 1000);
    return () => window.clearInterval(t);
  }, [fresh]);
  // Строка появилась на прежнем экране, а потом открыли список: она уже в нём (замечание 1203).
  useEffect(() => {
    if (hash.startsWith("#/notifications")) setFresh(null);
  }, [hash]);

  // Уведомление с заблокированного экрана (ADR-0104): нажатие открывает объект. Программа была закрыта — адрес ждал входа.
  const tapped = useCallback(
    (hash: string) => {
      const { href, id } = pushTarget(hash, me);
      if (id) void api.readNotification(session, id).finally(refreshNews);
      return href;
    },
    [me, session, refreshNews],
  );
  useEffect(() => {
    if (route.section === OPEN_SECTION) replaceRoot(tapped(hash));
  }, [route.section, hash, tapped]);
  // Просят разрешение (ADR-0121): лист поверх экрана, на котором сотрудник был.
  const [ask, setAsk] = useState<string | null>(null);
  useEffect(() => {
    if (route.section !== ASK_SECTION) return;
    setAsk(route.tab || null);
    replaceRoot("#/");
  }, [route.section, route.tab]);
  useEffect(() => onPushTap((hash) => confirmLeave(() => goRoot(tapped(hash)))), [tapped]);
  useEffect(() => void renewPush(session, me.user_id).catch(() => undefined), [session, me.user_id]);

  // Сканер по Bluetooth: код товара открывает карточку, как на компьютере.
  useScanner(
    (code) => {
      if (/^\d+$/.test(code) && [8, 12, 13, 14].includes(code.length) && !/^99\d{10}$/.test(code) && !isValidGtin(code)) say(tr("kit.barcode_checksum_error"));
      else void openCode(env, code);
    },
    true,
    (code) => scanOpensCard(window.location.hash, code) && !document.querySelector('[aria-modal="true"]'),
  );

  // «Главная» и «Мой профиль» — у каждого, остальные разделы — по правам.
  const asked = (route.section || "home") as Section;
  const section = allowed.includes(asked) || asked === "home" || asked === "staff" ? asked : null;
  const to = (href: string) => () => confirmLeave(() => goRoot(href));
  // В кассе внизу её собственные кнопки, камера — на весь экран.
  const nav = !["pos", "scan"].includes(route.section);
  return (
    <NumbersContext.Provider value={numbers}>
      <ActorContext.Provider value={me}>
        <EnvContext.Provider value={env}>
          <div className="m-app">
            {ready ? (
              <FootSlot.Provider value={foot}>
                <Fragment key={epoch}>
                  <Screen route={route} hash={hash} section={section} onRead={refreshNews} onNumbers={setNumbers} onMe={onMe} onUnlink={onUnlink} />
                </Fragment>
              </FootSlot.Provider>
            ) : (
              <Loading />
            )}
            <div ref={setFoot} className="m-foot" />
            {nav && (
              <nav className="m-bar" data-nav aria-label={tr("m.menu")}>
                <BarButton icon="home" name={tr("m.home")} current={asked === "home"} onClick={to("#/home")} />
                <BarButton icon="barcode" name={tr("m.scanner")} onClick={() => go("#/scan")} />
                {allowed.includes("pos") && <BarButton icon="pos" name={tr("kit.till")} till onClick={to("#/pos")} />}
                {allowed.includes("assistant") && <BarButton icon="assistant" name={tr("settings.assistant")} current={asked === "assistant"} onClick={to("#/assistant")} />}
                <BarButton icon="bell" name={tr("kit.notifications")} badge={unread} current={route.section === "notifications"} onClick={to("#/notifications")} />
              </nav>
            )}
            {!toast && fresh && (
              <button
                type="button"
                className="m-toast"
                data-news
                onClick={() => {
                  void api.readNotification(session, fresh.id).finally(refreshNews);
                  setFresh(null);
                  go(noteHref(fresh, me) ?? "#/notifications");
                }}
              >
                {fresh.title}
              </button>
            )}
          </div>
          {ask && <AnswerSheet key={ask} id={ask} onClose={() => setAsk(null)} />}
          {win && (
            <div className="m-window">
              <PhoneContext.Provider value={KIT}>{win(() => setWindow(null))}</PhoneContext.Provider>
            </div>
          )}
          <LeaveGuardHost />
          <UnsentAsk />
          <SaveNoteHost />
          {children}
          {toast && (
            <div className="m-toast" role="status" onClick={() => setToast(null)}>
              {toast}
            </div>
          )}
        </EnvContext.Provider>
      </ActorContext.Provider>
    </NumbersContext.Provider>
  );
}

/** Код со сканера: чек, товар или — если это не товар — общий поиск с этим кодом. */
export async function openCode(env: Env, code: string): Promise<void> {
  try {
    if (/^99\d{10}$/.test(code)) {
      const c = await api.checkByCode(env.session, code);
      return go(`#/sales/checks/${c.id}`);
    }
    const b = await api.barcode(env.session, code);
    go(`#/stock/products/${b.product_id}?sku=${b.sku_id}`);
  } catch {
    go(`#/search?q=${encodeURIComponent(code)}`);
  }
}
