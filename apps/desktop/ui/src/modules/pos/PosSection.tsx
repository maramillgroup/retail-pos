import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type KeyboardEvent, type ReactNode } from "react";
import {
  Banner,
  CheckReceipt,
  DataTable,
  DutyIcon,
  PickList,
  PosAsk,
  PosBack,
  PosBills,
  PosButton,
  PosCard,
  PosChoice,
  PosConfirm,
  fold,
  latinText,
  PosError,
  PosDateField,
  PosField,
  PosFold,
  PosFoot,
  PosFill,
  PosItem,
  PosKey,
  PosLabel,
  PosLines,
  PosLink,
  PosMeta,
  PosModal,
  PosNote,
  PosPad,
  Checkbox,
  PosNotice,
  PosPay,
  PosPromo,
  PosChecks,
  PosPayMethods,
  PosQty,
  PosResult,
  PosResults,
  PosSearchState,
  PosLoading,
  PosMenu,
  PosBarIcon,
  PosRow,
  PosScan,
  PosScreen,
  PosSlot,
  PosSize,
  PosStaff,
  PosStat,
  PosToast,
  PosTotal,
  Skeleton,
  StatusPill,
  formatDateTime,
  formatDate,
  formatMoney,
  formatPercentBp,
  moneyRules,
  openWhatsApp,
  parseMoneyField,
  notFoundText,
  dateError,
  todayIso,
  PHONE_PLACEHOLDER,
  numberField,
  numberText,
  plural,
  useNumbers,
  usePhone,
  useScanner,
  type Column,
  type PosLine,
} from "@retail/ui-kit";
import { showNotice } from "../../app/notice";
import { noHas, noText, typedNo } from "../../app/docNumber";
import { confirmation, errText, type PosEnv } from "./env";
import { TillAlert, TillBell } from "../notify/till";
import { OtherShifts } from "./OtherShifts";
import { hhmm } from "./time";
import { CustomerPlate } from "./CustomerPlate";
import { OrderPlate } from "./OrderPlate";
import { CheckTape, checkNo, lineTitle, promoText } from "./CheckTape";
import { useReceiptLook, type ReceiptLook } from "./receiptLook";
import { flushHeld, hasHeld, holdLater, keepDraft } from "./autoHold";
import { afterPosted } from "./posted";
import {
  api,
  RequestError,
  type CartLineInput,
  type CheckInput,
  type CheckOrder,
  type CheckLineView,
  type CheckSummary,
  type CheckView,
  type Confirmation,
  type CustomerFound,
  type PosState,
  type CashPayees,
  type QuoteView,
  type ReasonView,
  type ReturnQuote,
  type ShiftReport,
  type StockProduct,
} from "../../api/client";
import { defaultSection } from "../../app/sections";
import { isPlaceLabel, isPlaceQuery, noBarcodeText } from "../../app/scan";
import { useLink, useReconnect } from "../../api/link";
import { DutyButton, dutyChanged } from "../duty/DutyButton";
import { REASON_OTHER } from "../../i18n/data";
import { printReceipt } from "./receiptPrint";
import { setHashQuietly } from "../../app/nav";
import { freeOf, hashParam } from "../stock/kinds";
import { detectPlatform, prefs } from "../../app/prefs";
import { PrintArea } from "../../app/PrintArea";
import { goodsArticles } from "../stock/goods";
import { tr, trForms } from "../../i18n";
import { PosActionConfirm, mayStart, useNeedsPin } from "../../app/security";

const CHECK_FORMS: [string, string, string] = trForms("common.check_forms");
/** Остался последний — словом единицы товара (замечание 513). */
const LAST: Record<string, string> = { pair: tr("pos.last_pair"), pcs: tr("pos.last_piece"), set: tr("pos.last_set") };
const PAIR_FORMS: [string, string, string] = trForms("pos.position_forms");
/** Бейдж сотрудника: «B» + 11 символов (ТЗ 7.7). */
const BADGE = /^B[0-9A-Z]{11}$/;
/** Штрихкод чека: «99» + номер из 10 цифр (ADR-0040 п. 2). */
const CHECK_CODE = /^99\d{10}$/;
const PAY_TEXT: Record<string, string> = { cash: tr("common.cash"), card: tr("common.card"), mixed: tr("common.mixed") };

type Pay = "cash" | "card" | "mixed";

/** «Смешанная»: на Mac клавишу F11 забирает система — показывает рабочий стол (замечание 531). */
const MIXED_KEY = detectPlatform(navigator.userAgent) === "macos" ? "F12" : "F11";

type Modal =
  | { kind: "pay" }
  | { kind: "done"; check: CheckView; /** Связь прерывалась — что вышло с чеком (замечание 1101). */ note?: string }
  | { kind: "held" }
  | { kind: "history" }
  | { kind: "check"; id: string; back: boolean }
  | { kind: "cash"; /** Операцию уже выбрали кнопкой (телефон): в окне только она. */ op?: "in" | "out" }
  | { kind: "close"; /** Последний на смене: его работа закончится вместе с ней (замечание 903). */ last?: string }
  | { kind: "crew" }
  | { kind: "discount"; sku: string }
  | { kind: "promo" }
  | { kind: "remove"; sku: string; /** Убрать одну штуку, а не всю строку. */ one?: boolean }
  | { kind: "nostock" }
  /** Один PIN-код на все скидки чека — перед оплатой (ADR-0142). */
  | { kind: "sign" }
  | { kind: "return"; check: CheckView }
  | { kind: "find" }
  | { kind: "report" };

/** Чек целиком оплачен заранее вместе с заказом. */
const isPrepaid = (q: QuoteView) => q.order?.paid === true && q.due === 0;

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Причины из справочника с «Другое» в конце (замечание 286). */
function reasonOptions(list: ReasonView[]): [string, string][] {
  const rest = list.filter((r) => r.name !== REASON_OTHER).map((r): [string, string] => [r.id, cap(r.name)]);
  const other = list.find((r) => r.name === REASON_OTHER);
  return other ? [...rest, [other.id, tr("kit.other")]] : rest;
}

/** «Отложено для заказов онлайн: 39 — 1» — почему свободно меньше, чем на складе (замечание 486). */
function reservedText(p: StockProduct): string {
  const held = p.skus.filter((s) => s.reserved > 0).map((s) => `${s.size_label ?? "—"} — ${s.reserved}`);
  return held.length ? tr("orders.reserved_hint", { count: held.join(", ") }).toLowerCase() : "";
}

/** Enter в окне — главное действие окна (кроме кнопок и списков: у них Enter свой). */
function useEnter(fn: () => void, on = true) {
  const cb = useRef(fn);
  cb.current = fn;
  useEffect(() => {
    if (!on) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== "Enter" || e.defaultPrevented || (t && (t.tagName === "BUTTON" || t.getAttribute("role") === "option"))) return;
      e.preventDefault();
      cb.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [on]);
}

/**
 * Касса — строго по макету RMK, кассовый размер (ТЗ §9.1; ADR-0038, ADR-0041): открытие смены → продажа (скан или поиск
 * → чек → оплата → «Чек проведён») → возврат по чеку → отложенные → история → внесение и изъятие → закрытие смены.
 * Клавиши: F2 оплатить, F3 возврат, F4 отложенные, F7 история, F8 внесение и изъятие, F9 / F10 / F11 — наличные, карта,
 * смешанная; Enter — оплатить или подтвердить; Esc — закрыть окно. Суммы, скидки, сдачу и остаток картой считает сервер.
 */
export function PosSection({ view: View = Sale, ...env }: PosEnv & { /** Экран продажи; у телефона — свой. */ view?: ComponentType<SaleProps> }) {
  const [pos, setPos] = useState<PosState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reasons, setReasons] = useState<ReasonView[]>([]);
  const [refused, setRefused] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      // Чек, отложенный при выходе или блокировке, — уже в «Отложенных» (замечания 431, 432).
      // Смена не открыта — отложить некуда: чек ждёт открытия (ADR-0061).
      const wait = hasHeld();
      const now = await api.posState(env.session);
      // Во вчерашнюю смену не откладывают: чек ждёт сегодняшней (ADR-0129).
      if (now.shift && !now.shift.overdue && wait) {
        setRefused(await flushHeld(env.session));
        setPos(await api.posState(env.session));
      } else setPos(now);
    } catch (e) {
      setError(errText(env, e, tr("pos.load_failed")));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [env.session]);
  useEffect(() => {
    void load();
    void api
      .references(env.session)
      .then((r) => setReasons(r.reasons))
      .catch(() => undefined);
  }, [load, env.session]);
  // Касса не загрузилась без связи — загружается сама, когда связь вернётся. Набранный чек остаётся на экране.
  useReconnect(() => {
    if (!pos) void load();
  });
  // Смены нет: что происходит на других компьютерах и есть ли связь, видно без перезахода в кассу (ADR-0082).
  const waiting = pos !== null && !pos.shift;
  useEffect(() => {
    if (!waiting) return;
    const t = window.setInterval(() => {
      api
        .posStateNow(env.session)
        .then((p) => (p.shift ? void load() : setPos(p)))
        .catch(() => undefined);
    }, 5_000);
    return () => window.clearInterval(t);
  }, [waiting, env.session, load]);
  // Кассу открыли, закрыли, кто-то отметился — число у значка «На смене» обновляется сразу (ADR-0128).
  const crew = pos && `${pos.shift?.id ?? ""} ${pos.staff.map((s) => s.user_id).join(" ")}`;
  useEffect(() => {
    if (crew !== null) dutyChanged();
  }, [crew]);
  if (error) return <Banner kind="error">{error}</Banner>;
  if (!pos) return <PosLoading />;
  if (!pos.shift) return <OpenShift env={env} pos={pos} phone={View !== Sale} onOpened={(p) => (hasHeld() ? void load() : setPos(p))} />;
  if (pos.shift.overdue) return <OverdueShift env={env} pos={pos} phone={View !== Sale} reasons={reasons} onClosed={() => void load()} />;
  return <View env={env} pos={pos} setPos={setPos} reasons={reasons} refused={refused} />;
}

/**
 * Вчерашнюю смену не закрыли (ADR-0129): до закрытия с пересчётом наличных касса не продаёт. Кому нельзя закрывать смену —
 * видит, кто может, и меняет сотрудника.
 */
function OverdueShift({ env, pos, phone, reasons, onClosed }: { env: PosEnv; pos: PosState; phone: boolean; reasons: ReasonView[]; onClosed: () => void }) {
  const rules = moneyRules(useNumbers());
  const shift = pos.shift;
  const home = () => (window.location.hash = "#/home");
  // «Закончить» у последнего вёл сюда же: после закрытия открывать закрытие ещё раз не нужно.
  useEffect(() => {
    if (hashParam(window.location.hash, "close")) setHashQuietly("#/pos");
  }, []);
  if (!shift) return null;
  const text = tr("pos.overdue", { no: noText(shift.number), day: formatDate(shift.opened_at) });
  return (
    <div className="uk-rmk" data-mode="sale">
      {env.me.permissions.includes("pos.shift.open_close") ? (
        <CloseDialog
          env={env}
          warn={text}
          staff={pos.staff}
          reasons={reasons}
          rules={rules}
          onClose={home}
          onClosed={(r) => {
            showNotice(tr("pos.shift_closed_no", { shift: noText(r.shift.number) }));
            onClosed();
          }}
        />
      ) : (
        <PosModal
          title={tr("pos.shift_closing")}
          center
          onClose={phone ? home : undefined}
          aside={
            !phone && (
              <PosButton kind="link" onClick={home}>
                {tr("pos.back_home")}
              </PosButton>
            )
          }
        >
          <PosNotice kind="warn">{text}</PosNotice>
          <PosNote>{tr("pos.overdue_no_right")}</PosNote>
          {env.onSwitch && !env.me.own_device && (
            <PosButton kind="plain" onClick={env.onSwitch}>
              {tr("pos.switch_staff")}
            </PosButton>
          )}
        </PosModal>
      )}
    </div>
  );
}

/**
 * Открытие смены (ADR-0113): кто открывает, остаток наличных с прошлой смены этой кассы и одна кнопка. Сумму не вводят;
 * не сошлась — исправляют после открытия. Других сотрудников отмечают в «Составе смены».
 */
function OpenShift({ env, pos, phone, onOpened }: { env: PosEnv; pos: PosState; phone: boolean; onOpened: (p: PosState) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  const [busy, setBusy] = useState(false);
  const pin = useNeedsPin("shift");
  // Открыто окно «Продолжить смену»: Enter в нём не открывает новую.
  const [taking, setTaking] = useState(false);
  // Без связи прежняя отметка не мешает: сервер запишет вошедшего и сюда (ADR-0082).
  const mine = pos.offline ? undefined : pos.elsewhere.find((s) => s.staff_ids.includes(env.me.user_id));
  const home = () => (window.location.hash = "#/home");
  const today = cap(new Date().toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" }));
  const cash = formatMoney(pos.cash_suggested ?? 0);
  const open = async () => {
    if (busy) return;
    setError(null);
    if (pin) return setAsked(true);
    setBusy(true);
    try {
      onOpened(await api.openShift(env.session, null));
    } catch (e) {
      setError(errText(env, e, tr("pos.shift_open_failed")));
    } finally {
      setBusy(false);
    }
  };
  useEnter(() => void open(), !asked && !taking);
  return (
    <div className="uk-rmk" data-mode="sale">
      {asked && (
        <PosConfirm
          right="pos.shift.open_close"
          title={tr("pos.shift_opening")}
          text={tr("pos.start_cash_sum", { sum: cash })}
          okLabel={tr("pos.open_shift")}
          onConfirm={async (by) => onOpened(await api.openShift(env.session, confirmation(by)))}
          onClose={() => setAsked(false)}
        />
      )}
      <PosModal
        title={tr("pos.shift_opening")}
        center
        // Телефон: крестик, как у остальных окон (замечание 1409).
        onClose={phone ? home : undefined}
        aside={
          !phone && (
            <PosButton kind="link" onClick={home}>
              {tr("pos.back_home")}
            </PosButton>
          )
        }
      >
        <PosNote>{today}</PosNote>
        <OtherShifts env={env} pos={pos} onTaken={onOpened} onAsk={setTaking} />
        {/* Общее устройство: кто работает и «Сменить сотрудника» — рядом; на личном он всегда один (ADR-0113). */}
        <PosStaff
          name={env.me.display_name}
          here={!mine}
          note={mine ? tr("pos.on_other_shift", { no: noText(mine.shift.number), name: mine.computer }) : tr("pos.will_open_shift")}
          action={
            env.onSwitch &&
            !env.me.own_device && (
              <PosButton kind="plain" small onClick={env.onSwitch}>
                {tr("pos.switch_staff")}
              </PosButton>
            )
          }
        />
        {mine && <PosNotice kind="warn">{tr("pos.on_other_shift_hint")}</PosNotice>}
        {/* Закреплены внизу окна: видны при любом числе сотрудников и высоте экрана (замечания 602, 803). */}
        <div className="uk-rmk__actions" data-stack="true">
          <PosTotal small label={tr(pos.cash_suggested === null ? "pos.cash_first" : "pos.cash_from_last")} value={cash} />
          <PosNote small>{tr(pos.cash_suggested === null ? (phone ? "pos.cash_first_hint_phone" : "pos.cash_first_hint") : phone ? "pos.cash_from_last_hint_phone" : "pos.cash_from_last_hint")}</PosNote>
          <PosError>{error}</PosError>
          <PosButton kind="open" disabled={busy} onClick={() => void open()}>
            {tr("pos.open_shift")}
          </PosButton>
        </div>
      </PosModal>
    </div>
  );
}

/** Товары и количество, которых не хватает: подтверждение действует только на них (замечание 434). */
const shortKey = (q: QuoteView) => q.shortages.map((s) => `${s.sku_id}:${s.need}`).join();

/** Что касса получает от смены: и у компьютера, и у телефона. */
export interface SaleProps {
  env: PosEnv;
  pos: PosState;
  setPos: (p: PosState) => void;
  reasons: ReasonView[];
  /** Почему сервер не отложил набранный раньше чек. */
  refused: string | null;
}

/** Артикул без дефисов и пробелов: «d101» — это «D-101». */
const bare = (text: string) => fold(text).replace(/[-\s./\\()]/g, "");

/** Чек в работе: строки, расчёт сервера, продавец, покупатель, заказ, отложенные. Правила одни для компьютера и телефона, экраны — свои. */
export function useSale({ env, pos, setPos, refused }: SaleProps) {
  const shift = pos.shift;
  const rules = moneyRules(useNumbers());
  const link = useLink();
  const phone = usePhone() !== null;
  const [lines, setLines] = useState<CartLineInput[]>([]);
  const [quote, setQuote] = useState<QuoteView | null>(null);
  /** «День рождения» — только кнопкой; проверяет и считает сервер. */
  const [birthday, setBirthday] = useState(false);
  const [checkId, setCheckId] = useState<string>(() => crypto.randomUUID());
  /** Чек продолжен из «Отложенных»: на другом устройстве его тоже могли продолжить (ADR-0141). */
  const [resumed, setResumed] = useState(false);
  const [seller, setSeller] = useState<string>("");
  /** Продавца поставила программа (на смене он был один), а не человек (замечание 807). */
  const autoSeller = useRef(false);
  const pickSeller = (id: string, auto = false) => {
    autoSeller.current = auto;
    setSeller(id);
    setSellerErr(null);
  };
  const [customer, setCustomer] = useState<CustomerFound | null>(null);
  /** Заказ онлайн, который выдают этим чеком (ADR-0072). */
  const [order, setOrder] = useState<CheckOrder | null>(null);
  const [sellerErr, setSellerErr] = useState<string | null>(null);
  const [pay, setPay] = useState<Pay>("cash");
  const [part, setPart] = useState("");
  const [modal, setModal] = useState<Modal | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  /** `until` — когда ошибка уходит сама: `action` — со следующим действием, `quote` — когда чек снова посчитан.
   *  `lines` — чек, при котором ошибка остаётся: строки вернула сама программа. */
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string; until?: "action" | "quote"; lines?: CartLineInput[] } | null>(refused ? { kind: "error", text: `${tr("pos.hold_failed")}: ${refused}` } : null);
  /** Нехватка, которую сервер уже подтвердил для этого чека (`shortKey`). */
  const [noStock, setNoStock] = useState("");
  const [q, setQ] = useState("");
  const [found, setFound] = useState<StockProduct[]>([]);
  const [searching, setSearching] = useState<"" | "busy" | "none">("");
  const scanRef = useRef<HTMLInputElement>(null);
  const can = (p: string) => env.me.permissions.includes(p);
  const canReturn = mayStart(env.me, "return");
  const canCash = mayStart(env.me, "cash") || mayStart(env.me, "cash_out");
  const partT = part.trim() ? parseMoneyField(part, rules) : null;
  /** «Оплатить» нажали, а наличная часть «Смешанной» не введена (замечание 382). */
  const [partAsked, setPartAsked] = useState(false);
  // Продолженный отложенный чек — в работе, а не в «Отложенных» (замечание 321); на сервере он остаётся отложенным,
  // пока его не оплатили, — программа может закрыться посреди продажи.
  const held = pos.held.filter((h) => !(lines.length > 0 && h.id === checkId));
  // Из продолженного отложенного убрали все строки — он больше не нужен: удаляется на сервере и не возвращается
  // в «Отложенные» (замечание 362, регресс 321).
  useEffect(() => {
    if (lines.length > 0 || !pos.held.some((h) => h.id === checkId)) return;
    const id = checkId;
    setCheckId(crypto.randomUUID());
    setResumed(false);
    void api
      .deleteHeld(env.session, id)
      .then(() => api.posStateNow(env.session))
      .then(setPos)
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines.length, checkId]);
  const [dropHeld, setDropHeld] = useState<CheckSummary | null>(null);
  // Чек опустел — «Добавлено: …» больше не к чему (замечание 363); ошибки остаются.
  useEffect(() => {
    if (lines.length > 0) return;
    setNotice((n) => (n?.kind === "ok" ? null : n));
    // «Выберите продавца» — об этом же чеке (замечание 806).
    setSellerErr(null);
    setOrder(null);
  }, [lines.length]);

  // Вошедший на смене один — он и продавец; чужое имя само не подставляется (замечание 429); ушёл со смены — продавец
  // снимается. На смену вышел второй — выбранного программой снимает она же, выбранный человеком остаётся (замечание 807).
  const onShift = pos.staff.some((s) => s.user_id === env.me.user_id);
  // На личном устройстве продавец — всегда его владелец (ADR-0113).
  const ownOf = (staff: PosState["staff"]) => (staff.some((s) => s.user_id === env.me.user_id) && (staff.length === 1 || env.me.own_device) ? env.me.user_id : "");
  const ownSeller = ownOf(pos.staff);
  useEffect(() => {
    if (ownSeller) {
      if (seller !== ownSeller) pickSeller(ownSeller, true);
    } else if (seller && (autoSeller.current || !pos.staff.some((s) => s.user_id === seller))) pickSeller("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pos.staff]);
  // «Оформить возврат» из карточки чека (замечание 420) — сразу окно возврата.
  useEffect(() => {
    const id = /^#\/pos\/return\/([0-9a-f-]{36})$/.exec(window.location.hash)?.[1];
    if (!id) return;
    setHashQuietly("#/pos");
    api
      .posCheck(env.session, id)
      .then((check) => setModal({ kind: "return", check }))
      .catch((e: unknown) => setNotice({ kind: "error", text: errText(env, e, tr("pos.check_open_failed")) ?? "" }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // «Выдать в кассе» из карточки заказа (ADR-0072): товар, покупатель и цены заказа — сразу в чеке.
  useEffect(() => {
    const id = hashParam(window.location.hash, "order");
    if (!id) return;
    setHashQuietly("#/pos");
    api
      .order(env.session, id)
      .then(async (v) => {
        const buyer = v.customer_id && can("pos.customer.find") ? await api.foundCustomer(env.session, v.customer_id).catch(() => null) : null;
        setLines(v.lines.map((l) => ({ sku_id: l.sku_id, qty: l.qty, discount: 0, discount_bp: null })));
        setOrder({ id, number: v.order.number, paid: v.order.paid, total: v.order.total });
        setCustomer(buyer);
        // Деньги за оплаченный заказ уже получены безналично.
        if (v.order.paid) setPay("card");
      })
      .catch((e: unknown) => setNotice({ kind: "error", text: errText(env, e, tr("pos.order_failed")) ?? "" }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // «Закончить» у последнего в кассе нажали на другом экране — сразу закрытие смены (ADR-0128).
  useEffect(() => {
    const name = hashParam(window.location.hash, "close");
    if (!name) return;
    setHashQuietly("#/pos");
    void closeShift(name);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Не отмечен на смене — продавать нельзя (замечание 429). Кто вошёл, программа знает: отмечает его сама с первой
  // оплатой или продолженным чеком, без окна и PIN-кода (ADR-0113).
  const join = async (): Promise<PosState | null> => {
    try {
      const now = await api.addStaff(env.session, null);
      setPos(now);
      setToast(tr("pos.marked_on_shift"));
      return now;
    } catch (e) {
      const text = errText(env, e, tr("pos.failed"));
      if (text) setNotice({ kind: "error", text, until: "action" });
      return null;
    }
  };
  /** Нажали «Оплатить» — вошедший отмечен, и оплата продолжается, когда касса узнала об этом. */
  const [payAfterJoin, setPayAfterJoin] = useState(false);
  const joining = useRef(false);

  const checkInput = (payments: CheckInput["payments"], hold: boolean): CheckInput => ({
    id: checkId,
    seller_id: pos.shared_sales ? null : seller || null,
    customer_id: customer?.id ?? null,
    lines,
    payments,
    hold,
    discount_confirmation: null,
    no_stock_confirmation: null,
    fiscal_number: null,
    typed_by: null,
    typed_at: null,
    birthday,
    order_id: order?.id ?? null,
    resumed,
  });
  // Вид чека загружен до оплаты: печать не ждёт сервер.
  const [look] = useReceiptLook(env.session);
  // Замок, автоблокировка, смена пользователя, «←» — непустой чек уходит в «Отложенные» (замечания 431, 432).
  const draft = useRef<CheckInput | null>(null);
  draft.current = lines.length > 0 ? checkInput([], true) : null;
  const paying = useRef<Promise<unknown> | undefined>(undefined);
  useEffect(
    () => () => {
      if (draft.current) holdLater(env.session, env.me.user_id, draft.current, paying.current);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [env.session],
  );
  // Программу могут закрыть в любой момент — набранное хранится на компьютере (вопрос 118, ADR-0061).
  useEffect(() => {
    keepDraft(env.me.user_id, draft.current);
  }, [lines, seller, customer, checkId, resumed, birthday, order, env.me.user_id]);

  // Наличная часть «Смешанной» — больше нуля и меньше суммы чека; ошибка у поля и уходит, как только сумма верна
  // (замечание 382).
  const partOver = pay === "mixed" && partT !== null && quote !== null && (partT >= quote.total || partT > quote.due);
  const partBad = pay === "mixed" && (part.trim() ? partT === null || partT <= 0 || partOver : partAsked);
  const partSent = pay === "mixed" && !partBad ? partT : null;

  // Заказ уже оплачен безналично: наличными его не оплатить, смешанной — только когда в чеке есть товар сверх заказа
  // (замечание 526).
  const payOff: Pay[] = !order?.paid ? [] : quote && quote.due > 0 ? ["cash"] : ["cash", "mixed"];
  const pickPay = (p: Pay) => {
    if (!payOff.includes(p)) setPay(p);
  };
  useEffect(() => {
    if (order?.paid && (pay === "cash" || (pay === "mixed" && quote?.due === 0))) setPay("card");
  }, [order, pay, quote]);

  // Оплату нажали, пока чек считается: окно откроется с новым расчётом — только для того же чека. Чек изменили или в
  // расчёте отказано — ожидание снято, оплату нажимают заново (замечание 551).
  const [payFor, setPayFor] = useState<CartLineInput[] | null>(null);
  const [quoteFailed, setQuoteFailed] = useState(false);
  // Последний посчитанный чек заказа: к нему возвращаемся, когда сервер отказал в лишней паре (замечание 812).
  const counted = useRef<{ order: string; lines: CartLineInput[] } | null>(null);
  // Чек — расчёт сервера при каждом изменении; смешанная — остаток картой тоже сервер.
  useEffect(() => {
    if (lines.length === 0) {
      setQuote(null);
      return;
    }
    let live = true;
    setQuoteFailed(false);
    const t = window.setTimeout(() => {
      api
        .quote(env.session, lines, { cash_part: partSent, customer_id: customer?.id, birthday, order_id: order?.id, check_id: checkId })
        .catch((e: unknown) => {
          // Чек стал меньше введённой наличной части — посчитать без неё: ошибка будет у поля.
          if (partSent === null || !(e instanceof RequestError) || e.status !== 422) throw e;
          return api.quote(env.session, lines, { customer_id: customer?.id, birthday, order_id: order?.id, check_id: checkId });
        })
        .then((r) => {
          if (!live) return;
          setQuote(r);
          counted.current = order ? { order: order.id, lines } : null;
          setNotice((n) => (n?.until === "quote" ? null : n));
        })
        .catch((e: unknown) => {
          if (!live) return;
          setPayFor(null);
          const back = counted.current;
          if (order && back?.order === order.id && back.lines !== lines && e instanceof RequestError && e.status === 422) {
            setNotice({ kind: "error", text: e.message, until: "action", lines: back.lines });
            setLines(back.lines);
            return;
          }
          setQuoteFailed(true);
          setNotice({ kind: "error", text: errText(env, e, tr("pos.check_calc_failed")) ?? "", until: "quote" });
        });
    }, 100);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, partSent, customer, birthday, order, checkId, env.session]);

  // Поиск товара по названию или артикулу — список под полем скана (макет RMK).
  useEffect(() => {
    const t = q.trim();
    if (t.length < 2 || /^\d{6,}$/.test(t) || BADGE.test(t.toUpperCase())) {
      setFound([]);
      setSearching("");
      return;
    }
    let live = true;
    // Признак загрузки — сразу, пока ждём сервер (замечание 322).
    setSearching("busy");
    const h = window.setTimeout(() => {
      api
        .searchProducts(env.session, t)
        .then((r) => {
          if (!live) return;
          // Место хранения — не товар: на кассе его код ничего не подбирает (замечание 1024).
          if (isPlaceQuery(t)) r = r.filter((p) => [p.name, p.article, p.factory_article].some((x) => x && [t, latinText(t)].some((q) => bare(x).includes(bare(q)))));
          setFound(r.slice(0, 6));
          setSearching(r.length ? "" : "none");
        })
        .catch(() => {
          if (!live) return;
          setFound([]);
          setSearching("");
        });
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(h);
    };
  }, [q, env.session]);

  // Фокус — всегда в поле скана, когда окон нет: и после «+», «−», × в строке чека, а не только после нового товара
  // (замечание 281).
  useEffect(() => {
    if (modal === null) scanRef.current?.focus();
  }, [modal, lines]);

  /** Добавленный товар до ответа сервера: название и цена уже были в поиске (замечание 1131). */
  const known = useRef(new Map<string, { label: string; price?: number }>());
  const add = (sku: string, label: string, price?: number) => {
    known.current.set(sku, { label, price });
    setLines((ls) => {
      const i = ls.findIndex((l) => l.sku_id === sku);
      if (i < 0) return [...ls, { sku_id: sku, qty: 1, discount: 0 }];
      return ls.map((l, k) => (k === i ? { ...l, qty: l.qty + 1 } : l));
    });
    setQ("");
    setFound([]);
    setNotice({ kind: "ok", text: tr("pos.added", { label }) });
  };
  // Товар и размер стрелками, Enter — в чек (замечание 386): ↑ ↓ — товар, ← → — размер; сначала — размер в наличии.
  const [at, setAt] = useState<[number, number] | null>(null);
  useEffect(() => setAt(null), [found]);
  const move = (key: string): boolean => {
    if (found.length === 0) return false;
    if (key === "ArrowLeft" || key === "ArrowRight") {
      if (!at) return false;
      const n = found[at[0]].skus.length;
      setAt([at[0], (at[1] + (key === "ArrowRight" ? 1 : n - 1)) % n]);
      return true;
    }
    if (key !== "ArrowDown" && key !== "ArrowUp") return false;
    const step = key === "ArrowDown" ? 1 : found.length - 1;
    const row = at ? (at[0] + step) % found.length : key === "ArrowDown" ? 0 : found.length - 1;
    setAt([row, Math.max(found[row].skus.findIndex((s) => freeOf(s) > 0), 0)]);
    return true;
  };

  // Бейдж в поле скана — продавец (ADR-0041); не на смене — сначала на смену.
  const badgeSeller = async (code: string) => {
    const by: Confirmation = { by: "badge", code };
    try {
      const p = await api.identifyStaff(env.session, by);
      if (env.me.own_device && p.user_id !== env.me.user_id) return setNotice({ kind: "error", text: tr("pos.badge_of_other") });
      if (!pos.staff.some((s) => s.user_id === p.user_id)) setPos(await api.addStaff(env.session, by));
      pickSeller(p.user_id);
      // Общие продажи (ADR-0080): бейдж только отмечает на смене.
      setNotice({ kind: "ok", text: tr(pos.shared_sales ? "pos.on_shift_named" : "pos.seller_named", { p: p.name }) });
    } catch (e) {
      const t = errText(env, e, tr("pos.badge_not_found"));
      if (t) setNotice({ kind: "error", text: t });
    }
  };

  // Скан: чек («99» + номер) — возврат по нему; бейдж — продавец; иначе — товар, повторный — +1 (ТЗ §9.1).
  const scan = async (raw: string) => {
    const code = raw.trim();
    setQ("");
    setFound([]);
    if (BADGE.test(code.toUpperCase())) return badgeSeller(code.toUpperCase());
    if (CHECK_CODE.test(code)) {
      try {
        setModal({ kind: "return", check: await api.checkByCode(env.session, code) });
      } catch (e) {
        if (errText(env, e, "") !== null) setNotice({ kind: "error", text: tr("pos.check_by_code_not_found", { code }), until: "action" });
      }
      return;
    }
    try {
      const b = await api.barcode(env.session, code);
      add(b.sku_id, `${b.name} · ${b.size_label ?? "—"}`);
    } catch (e) {
      // Неизвестный штрихкод — заметно, с самим кодом (замечание 288); метка места — «это метка места хранения» (замечание 1024).
      if (errText(env, e, "") !== null) setNotice({ kind: "error", text: noBarcodeText(code, tr("pos.barcode_missing", { code })), until: "action" });
    }
  };
  // «Штрихкод не найден» — до следующего действия (замечание 387).
  useEffect(() => setNotice((n) => (n?.until === "action" && n.lines !== lines ? null : n)), [lines, modal, pay, seller, part]);
  useScanner((code) => void scan(code), modal === null);

  const reset = () => {
    // Новый чек — без строки «Добавлено: …» от прежнего (замечание 363).
    setNotice(null);
    // На смене двое и больше — продавца выбирают в каждом чеке (вопрос 134, замечание 488).
    pickSeller(ownSeller, true);
    setLines([]);
    setBirthday(false);
    setCustomer(null);
    setOrder(null);
    setQuote(null);
    setNoStock("");
    setPart("");
    setPartAsked(false);
    setCheckId(crypto.randomUUID());
    setResumed(false);
  };
  const refresh = async () => setPos(await api.posStateNow(env.session));
  /** Чек, про который неизвестно, проведён ли он: на оплату не пришёл ответ (замечание 1101). */
  const [unsure, setUnsure] = useState<string | null>(null);
  const settled = useRef("");
  const lost = useRef("");
  // Чек проведён: новый чек — пустой или с тем, что добавили после оплаты; деньги за проведённое второй раз не взять.
  const settle = (c: CheckView, broken: boolean) => {
    if (settled.current === c.id) return;
    settled.current = c.id;
    setUnsure(null);
    // На экране уже другой чек — его не трогать.
    const mine = c.id === checkId;
    const { rest, gone } = mine ? afterPosted(lines, c) : { rest: [], gone: false };
    if (mine) {
      const [buyer, by, auto] = [customer, seller, autoSeller.current];
      reset();
      // Следующий чек — снова «Наличные» (замечание 422).
      setPay("cash");
      if (rest.length > 0) {
        setLines(rest);
        setCustomer(buyer);
        pickSeller(by, auto);
      }
    }
    const note = rest.length > 0 ? (gone ? "pos.paid_check_differs" : "pos.paid_rest_stays") : gone ? "pos.paid_more_than_cart" : "pos.paid_after_all";
    setModal({ kind: "done", check: c, note: broken ? tr(note) : undefined });
    void refresh().catch(() => undefined);
  };
  const settleRef = useRef(settle);
  settleRef.current = settle;
  // Спрашивать, пока не ответят: проведён — показать, нет такого чека — оплачивать заново тем же номером.
  useEffect(() => {
    if (unsure === null) return;
    let live = true;
    const ask = () =>
      api.posCheckNow(env.session, unsure).then(
        (c) => {
          if (!live) return;
          if (c.status === "held") setUnsure(null);
          else settleRef.current(c, true);
        },
        (e: unknown) => {
          if (live && e instanceof RequestError && !e.offline && e.status < 500) setUnsure(null);
        },
      );
    const t = window.setInterval(() => void ask(), 2_500);
    return () => {
      live = false;
      window.clearInterval(t);
    };
  }, [unsure, env.session]);
  const askRemove = useNeedsPin("remove_line");
  const less = (sku: string) => setLines((ls) => ls.map((x) => (x.sku_id === sku ? { ...x, qty: Math.max(1, x.qty - 1) } : x)));
  const drop = (sku: string) => setLines((ls) => ls.filter((x) => x.sku_id !== sku));
  // Идёт полная инвентаризация — продажи и возвраты остановлены (ADR-0052): касса сама видит начало и конец. Возврат к продаже
  // не ждёт перезахода в кассу.
  const stopped = pos.inventory;
  const shiftId = pos.shift?.id;
  const others = (p: PosState) => [...p.staff.map((x) => x.user_id), ...p.held.map((x) => x.id)].join();
  const seen = others(pos);
  // Идёт закрытие смены: итог «Смена № N закрыта» остаётся до «Готово» — за ним блокировка (ADR-0068), опрос экран не меняет.
  const closing = useRef(false);
  closing.current = modal?.kind === "close";
  useEffect(() => {
    const t = window.setInterval(() => {
      api
        .posStateNow(env.session)
        .then((p) => {
          if (closing.current) return;
          // Смену продолжили на другом компьютере — касса здесь закрывается (ADR-0082).
          // Программу не закрывали с вечера — утром касса просит закрыть вчерашнюю смену (ADR-0129).
          // В общей смене на другом устройстве отметились, отложили или продолжили чек (ADR-0141).
          if (p.inventory !== stopped || p.shift?.id !== shiftId || p.shift?.overdue || others(p) !== seen) setPos(p);
        })
        .catch(() => undefined);
    }, 15_000);
    return () => window.clearInterval(t);
  }, [env.session, stopped, shiftId, seen, setPos]);

  // F2 сразу после «+»: чек ещё считается — оплата откроется с новым расчётом, а не со старыми суммой и остатком.
  const fresh = quote !== null && quote.lines.length === lines.length && lines.every((l, i) => quote.lines[i].sku_id === l.sku_id && quote.lines[i].qty === l.qty && quote.lines[i].manual === l.discount) && (quote.birthday?.applied ?? false) === (birthday && (quote.birthday?.available ?? false));
  useEffect(() => {
    if (payFor === null) return;
    if (payFor !== lines) return setPayFor(null);
    if (!fresh) return;
    setPayFor(null);
    payNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payFor, lines, fresh]);
  const payNow = () => {
    if (lines.length === 0 || stopped !== null) return;
    if (!quote || !fresh) {
      // Расчёт не удался (нет ответа, лишнее количество) — посчитать ещё раз.
      const next = quoteFailed ? [...lines] : lines;
      if (quoteFailed) setLines(next);
      return setPayFor(next);
    }
    if (!onShift) {
      // Второе нажатие, пока первое ждёт сервер, не отмечает дважды.
      if (joining.current) return;
      joining.current = true;
      void join()
        .then((now) => {
          if (!now) return;
          // Продаёт тот, кто вошёл: второй раз его не спрашивают.
          if (!seller) pickSeller(env.me.user_id);
          setPayAfterJoin(true);
        })
        .finally(() => (joining.current = false));
      return;
    }
    // Без продавца не оплатить; ошибка у поля «Продавец» (замечание 317).
    if (!seller && !pos.shared_sales) {
      setSellerErr(pos.staff.length >= 2 ? tr("pos.choose_seller") : tr("pos.choose_seller_one"));
      const field = document.getElementById("pos-seller");
      field?.focus({ preventScroll: true });
      // Вместе с ошибкой под полем и выше закреплённой оплаты (замечание 802).
      requestAnimationFrame(() => field?.closest(".uk-rmk__card")?.scrollIntoView({ block: "start" }));
      return;
    }
    if (pay === "mixed" && (partT === null || partBad)) return setPartAsked(true);
    if (waiting.length > 0) return setModal({ kind: "sign" });
    afterSign();
  };
  /** Скидки, которые ставят сразу, а подтверждают перед оплатой: их называет сервер (ADR-0142). */
  const waiting = (quote?.lines ?? []).filter((l) => l.confirm);
  const afterSign = () => setModal({ kind: quote && quote.shortages.length > 0 && noStock !== shortKey(quote) ? "nostock" : "pay" });
  const signed = () => {
    setQuote((v) => v && { ...v, lines: v.lines.map((l) => ({ ...l, confirm: false })) });
    afterSign();
  };
  /** Подтвердить некому или отказали — продать без этих скидок: оплата откроется с новой суммой. */
  const sellWithout = () => {
    const next = lines.map((l) => (waiting.some((w) => w.sku_id === l.sku_id) ? { ...l, discount: 0, discount_bp: null } : l));
    setModal(null);
    setLines(next);
    setPayFor(next);
  };
  /** Сервер ответил «этот чек уже проведён, а прислали другое» — взять проведённый. */
  const posted = (e: unknown): Promise<CheckView> => {
    if (e instanceof RequestError && e.code === "already_posted") return api.posCheckNow(env.session, checkId);
    throw e;
  };
  useEffect(() => {
    if (!payAfterJoin || !onShift || (ownSeller && seller !== ownSeller)) return;
    setPayAfterJoin(false);
    payNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payAfterJoin, onShift, seller]);
  const payCheck = async (pays: { method: string; amount: number; cash_given: number | null }[]) => {
    setUnsure(null);
    let broken = checkId === lost.current;
    const sent = api.createCheck(env.session, checkInput(pays, false));
    paying.current = sent;
    const c = await sent
      .catch((e: unknown) => {
        broken = true;
        return posted(e);
      })
      .catch((e: unknown) => {
        // Остаток или цена изменились — пересчитать: окно подтверждения спросит снова (замечание 434).
        setLines((ls) => [...ls]);
        if (e instanceof RequestError && (e.offline || e.status >= 500)) {
          lost.current = checkId;
          setUnsure(checkId);
          throw new RequestError(0, "unsure", tr("pos.payment_unsure"));
        }
        // Чек продолжили на другом устройстве: набранное остаётся, продать ли его ещё раз — решает сотрудник.
        if (resumed && e instanceof RequestError && e.code === "conflict") {
          setResumed(false);
          setCheckId(crypto.randomUUID());
        }
        // Смену закрыли на другом устройстве (ADR-0141): чек уйдёт в «Отложенные» и дождётся новой.
        if (e instanceof RequestError && e.code === "no_shift") void refresh().catch(() => undefined);
        throw e;
      })
      .finally(() => (paying.current = undefined));
    settle(c, broken);
  };
  const hold = async (): Promise<boolean> => {
    if (lines.length === 0) return true;
    try {
      const c = await api.createCheck(env.session, checkInput([], true)).catch(posted);
      // Чек, который откладывают, уже оплачен: ответ на оплату потерялся.
      if (c.status !== "held") {
        settle(c, true);
        return false;
      }
      reset();
      // Следующий чек — снова «Наличные», как после оплаты (замечания 422 и 1003).
      setPay("cash");
      await refresh();
      setModal(null);
      setToast(tr(phone ? "pos.check_held_phone" : "pos.check_held"));
      return true;
    } catch (e) {
      setModal(null);
      setNotice({ kind: "error", text: errText(env, e, tr("pos.hold_failed")) ?? "" });
      return false;
    }
  };
  // Смену закрывают с набранным чеком — он уходит в «Отложенные», и окно спросит о нём, а не потеряет.
  const closeShift = async (last?: string) => {
    if (await hold()) setModal({ kind: "close", last });
  };
  /** «На смене»: пока окно открыто, клавиши и сканер кассы заняты им. */
  const duty = {
    open: modal?.kind === "crew",
    onOpen: (v: boolean) => setModal(v ? { kind: "crew" } : null),
    onCloseTill: (name: string) => void closeShift(name),
    onChanged: () => void refresh().catch(() => undefined),
  };
  // Покупатель отложенного чека; без права искать покупателей — только имя, чтобы чек его не потерял.
  const heldCustomer = async (c: CheckView): Promise<CustomerFound | null> => {
    if (!c.customer || c.customer.name === null) return null;
    const { id, name } = c.customer;
    const short: CustomerFound = { id, first_name: name, last_name: null, phone_tail: "", birthday: null, sizes: [] };
    return can("pos.customer.find") ? api.foundCustomer(env.session, id).catch(() => short) : short;
  };
  const resume = async (s: CheckSummary) => {
    const staff = (onShift ? pos : await join())?.staff;
    if (!staff) return false;
    try {
      const c = await api.resumeHeld(env.session, s.id);
      const kept = await heldCustomer(c);
      if (!(await hold())) return false;
      // Акции считаются заново, ручная скидка и продавец — как отложили; продавец уже не на смене — выбрать заново (замечание 435).
      setLines(c.lines.map((l) => ({ sku_id: l.sku_id, qty: l.qty, discount: l.discount_kind === "manual" ? l.discount : 0, discount_bp: null })));
      setBirthday(c.lines.some((l) => l.discount_kind === "birthday"));
      if (c.seller_id === null || env.me.own_device) pickSeller(ownOf(staff), true);
      else pickSeller(staff.some((p) => p.user_id === c.seller_id) ? c.seller_id : "");
      setCustomer(kept);
      setOrder(c.order);
      if (c.order?.paid) setPay("card");
      setNoStock("");
      setCheckId(c.id);
      setResumed(true);
      setModal(null);
      setToast(tr("pos.held_opened"));
      // Чек с другого устройства теперь под новым id.
      if (c.id !== s.id) void refresh().catch(() => undefined);
      return true;
    } catch (e) {
      void refresh().catch(() => undefined);
      setNotice({ kind: "error", text: errText(env, e, tr("pos.held_open_failed")) ?? "" });
      return false;
    }
  };

  /** «Отложенные» — и с других устройств: список обновляется, когда его открывают. */
  const heldOpen = modal?.kind === "held";
  useEffect(() => {
    if (heldOpen) void refresh().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heldOpen]);

  // Клавиши кассы (ADR-0041); при открытом окне — только Esc и Enter окна.
  const keys = useRef<(e: globalThis.KeyboardEvent) => void>(() => undefined);
  keys.current = (e) => {
    if (modal !== null || document.querySelector('[role="dialog"]')) return;
    const act: Record<string, (() => void) | undefined> = {
      F2: payNow,
      // Права на возврат и на внесение нет — подтверждает сотрудник с этим правом (замечание 567).
      F3: stopped === null && canReturn ? () => setModal({ kind: "find" }) : undefined,
      F4: () => setModal({ kind: "held" }),
      F7: () => setModal({ kind: "history" }),
      F8: canCash ? () => setModal({ kind: "cash" }) : undefined,
      F9: () => pickPay("cash"),
      F10: () => pickPay("card"),
      [MIXED_KEY]: () => pickPay("mixed"),
    };
    const f = act[e.key];
    if (!f) return;
    e.preventDefault();
    f();
  };
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const onScanKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      setQ("");
      setFound([]);
      return;
    }
    if (move(e.key)) return e.preventDefault();
    if (e.key !== "Enter") return;
    e.preventDefault();
    const picked = at && found[at[0]]?.skus[at[1]];
    if (picked) return add(picked.sku_id, `${found[at[0]].name} · ${picked.size_label ?? "—"}`, found[at[0]].sale_price);
    const t = q.trim();
    // Пустое поле — Enter оплачивает (ADR-0041).
    if (!t) return payNow();
    // Сканер в русской раскладке набирает бейдж и метку места русскими буквами (замечание 468).
    const latin = latinText(t);
    if (/^\d{6,}$/.test(t) || BADGE.test(latin.toUpperCase()) || (found.length === 0 && isPlaceLabel(t))) return void scan(latin);
    const only = found.length === 1 ? found[0].skus.filter((s) => freeOf(s) > 0) : [];
    if (only.length === 1) add(only[0].sku_id, `${found[0].name} · ${only[0].size_label ?? "—"}`, found[0].sale_price);
  };

  const view = (sku: string) => quote?.lines.find((x) => x.sku_id === sku);
  const cart: PosLine[] = lines.map((l, i) => {
    const v = view(l.sku_id);
    const early = v ? undefined : known.current.get(l.sku_id);
    const last = v && v.stock === l.qty ? LAST[v.unit_code] ?? LAST.pcs : null;
    return {
      key: l.sku_id,
      n: i + 1,
      name: v ? lineTitle(v) : (early?.label ?? "…"),
      code: v?.barcode ?? "",
      stock: last ?? (v ? String(v.stock).replace("-", "−") : ""),
      stockText: last ?? (v ? tr("pos.in_store", { stock: v.stock }) : ""),
      short: v && v.stock < l.qty ? [tr("pos.short_line", { qty: l.qty, stock: Math.max(v.stock, 0) }), v.reserved > 0 ? tr("orders.reserved_hint", { count: v.reserved }).toLowerCase() : ""].filter(Boolean).join(" · ") : undefined,
      qty: l.qty,
      price: v ? formatMoney(v.price) : early?.price === undefined ? "…" : formatMoney(early.price),
      disc: v && v.discount > 0 ? `−${formatMoney(v.discount)}` : "",
      promo: v ? promoText(v) : undefined,
      waits: v?.confirm ? tr("pos.discount_waits") : undefined,
      // Сумму считает сервер: до ответа известна только цена одной пары.
      sum: v ? formatMoney(v.amount) : early?.price !== undefined && l.qty === 1 ? formatMoney(early.price) : "…",
      noDisc: v?.prepaid ? tr("pos.order_no_discount") : undefined,
    };
  });
  const total = quote?.total ?? 0;
  /** Весь чек — уже оплаченный заказ: платить нечего, только выдать. */
  const issue = quote !== null && isPrepaid(quote);
  return {
    shift,
    rules,
    link,
    lines,
    setLines,
    quote,
    waiting,
    signed,
    sellWithout,
    birthday,
    setBirthday,
    checkId,
    seller,
    pickSeller,
    customer,
    setCustomer,
    order,
    sellerErr,
    pay,
    setPay,
    part,
    setPart,
    modal,
    setModal,
    setToast,
    notice,
    setNotice,
    setNoStock,
    q,
    setQ,
    found,
    searching,
    scanRef,
    can,
    canReturn,
    canCash,
    partT,
    setPartAsked,
    held,
    dropHeld,
    setDropHeld,
    checkInput,
    look,
    payCheck,
    unsure,
    partBad,
    payOff,
    pickPay,
    add,
    at,
    reset,
    refresh,
    askRemove,
    less,
    drop,
    stopped,
    payNow,
    hold,
    closeShift,
    duty,
    resume,
    onScanKey,
    view,
    cart,
    total,
    issue,
    toast,
    scan,
  };
}

export type SaleState = ReturnType<typeof useSale>;

function Sale(props: SaleProps) {
  const { env, pos } = props;
  const sale = useSale(props);
  const {
    link,
    lines,
    setLines,
    canReturn,
    canCash,
    quote,
    setBirthday,
    checkId,
    seller,
    pickSeller,
    customer,
    setCustomer,
    order,
    sellerErr,
    pay,
    part,
    setPart,
    modal,
    setModal,
    notice,
    setNotice,
    q,
    setQ,
    found,
    searching,
    scanRef,
    can,
    setPartAsked,
    held,
    partBad,
    payOff,
    pickPay,
    add,
    at,
    reset,
    askRemove,
    less,
    drop,
    stopped,
    payNow,
    closeShift,
    onScanKey,
    cart,
    total,
    issue,
  } = sale;
  return (
    <>
      <PosScreen
        mode="sale"
        covered={modal !== null && modal.kind !== "crew"}
        bar={
          <>
            {/* Шапка по ТЗ ревизии 255 (замечание 326): слева «←» и «Касса», справа точка связи, «На смене» (ADR-0128) и три значка с
                подсказками; на узком окне — точка и ☰ с теми же пунктами. Между «Касса» и точкой связи — новое уведомление, колокольчик —
                первым из значков (ADR-0084). */}
            <PosBack label={tr("pos.to_home")} onClick={() => (window.location.hash = "#/home")} />
            <h1>{tr("pos.title.sale")}</h1>
            <PosFill>{env.notes && <TillAlert session={env.session} notes={env.notes} hold={modal !== null} />}</PosFill>
            <PosLink online={!link.offline} onlineOnly={link.localFailed} />
            {env.notes && <TillBell session={env.session} notes={env.notes} />}
            <DutyButton env={env} icon={(p) => <DutyIcon till {...p} />} {...sale.duty} />
            <span className="uk-rmk__icons uk-rmk__wide-only">
              <PosBarIcon icon="info" label={tr("pos.shift_report")} onClick={() => setModal({ kind: "report" })} />
              <PosBarIcon icon="lock" label={tr("pos.lock_till")} onClick={() => env.onLock(tr("pos.till_locked"))} />
              {can("pos.shift.open_close") && <PosBarIcon icon="exit" label={tr("pos.close_shift")} onClick={() => void closeShift()} />}
            </span>
            <PosMenu
              items={[
                { text: tr("pos.shift_report"), onClick: () => setModal({ kind: "report" }) },
                { text: tr("pos.lock_till"), onClick: () => env.onLock(tr("pos.till_locked")) },
                ...(can("pos.shift.open_close") ? [{ text: tr("pos.close_shift"), danger: true, separated: true, onClick: () => void closeShift() }] : []),
              ]}
            />
          </>
        }
        main={
          <>
            <PosScan
              value={q}
              inputRef={scanRef}
              onChange={(v) => {
                setQ(v);
                if (notice?.kind === "error") setNotice(null);
              }}
              onKeyDown={onScanKey}
              activeId={at ? "pos-found-active" : undefined}
              results={
                found.length > 0 ? (
                  <PosResults>
                    {found.map((p, row) => (
                      <PosResult
                        key={p.product_id}
                        name={p.name}
                        meta={[formatMoney(p.sale_price), goodsArticles(p), reservedText(p)].filter(Boolean).join(" · ")}
                        sizes={p.skus.map((s, col) => (
                          <PosSize
                            key={s.sku_id}
                            id={at?.[0] === row && at[1] === col ? "pos-found-active" : undefined}
                            active={at?.[0] === row && at[1] === col}
                            label={freeOf(s) > 0 ? `${s.size_label ?? "—"} · ${freeOf(s)}` : (s.size_label ?? "—")}
                            none={freeOf(s) <= 0}
                            ariaLabel={tr("pos.product_size", { p: p.name, sizeLabel: s.size_label ?? "—", qty: freeOf(s) > 0 ? tr("pos.in_store_suffix", { qty: freeOf(s) }) : tr("pos.none_in_store_suffix") })}
                            onClick={() => add(s.sku_id, `${p.name} · ${s.size_label ?? "—"}`, p.sale_price)}
                          />
                        ))}
                      />
                    ))}
                  </PosResults>
                ) : searching ? (
                  <PosSearchState busy={searching === "busy"} text={searching === "busy" ? tr("pos.searching") : noBarcodeText(q, notFoundText(q))} />
                ) : undefined
              }
            />
            {stopped !== null && <PosNotice kind="error">{tr("pos.inventory_running", { n: noText(stopped) })}</PosNotice>}
            {notice && <PosNotice kind={notice.kind}>{notice.text}</PosNotice>}
            <PosLines
              lines={cart}
              onDec={(sku) => {
                if ((lines.find((x) => x.sku_id === sku)?.qty ?? 0) < 2) return;
                // Уменьшить количество — тоже убрать товар из чека (замечание 618).
                if (askRemove) setModal({ kind: "remove", sku, one: true });
                else less(sku);
              }}
              onInc={(sku) => setLines((ls) => ls.map((x) => (x.sku_id === sku ? { ...x, qty: x.qty + 1 } : x)))}
              onRemove={(sku) => (askRemove ? setModal({ kind: "remove", sku }) : drop(sku))}
              onDisc={mayStart(env.me, "discount") ? (sku) => setModal({ kind: "discount", sku }) : undefined}
            />
          </>
        }
        side={
          <>
            {pos.shared_sales ? (
              <PosCard>
                <PosNote>{tr("pos.shared_sales")}</PosNote>
              </PosCard>
            ) : env.me.own_device ? null : (
              <PosCard>
                <PosLabel htmlFor="pos-seller">{tr("common.seller")}</PosLabel>
                <PickList
                  id="pos-seller"
                  label={tr("common.seller")}
                  value={seller}
                  placeholder={tr("common.not_selected")}
                  options={[["", tr("common.not_selected")], ...pos.staff.map((s): [string, string] => [s.user_id, s.name])]}
                  invalid={Boolean(sellerErr)}
                  onChange={(v) => pickSeller(v)}
                />
                {sellerErr && <PosError>{sellerErr}</PosError>}
              </PosCard>
            )}
            {order && <OrderPlate order={order} onDrop={reset} />}
            {(customer || can("pos.customer.find")) && (
              <CustomerPlate
                key={checkId}
                session={env.session}
                customer={customer}
                onPick={(c) => {
                  setCustomer(c);
                  // Скидка ко дню рождения — этого покупателя: другому её применяют заново.
                  setBirthday(false);
                  scanRef.current?.focus();
                }}
                onError={(e, fallback) => errText(env, e, fallback)}
              />
            )}
            <PosFoot>
              <PosCard>
                {/* «Позиций» — строки чека (замечание 280). */}
                <PosRow label={tr("pos.positions")} value={String(lines.length)} />
                <PosRow label={tr("kit.discount")} value={quote && quote.discount_total > 0 ? `−${formatMoney(quote.discount_total)}` : formatMoney(0)} />
                {quote?.promos.map((p) => (
                  <PosPromo
                    key={p.id}
                    name={p.name}
                    note={`${p.id === quote.birthday?.promo_id ? `${tr("pos.promo_by_hand")} · ` : ""}−${formatMoney(p.discount)}`}
                    onRemove={p.id === quote.birthday?.promo_id ? () => setBirthday(false) : undefined}
                  />
                ))}
                <PosTotal label={tr("kit.total")} value={formatMoney(total)} />
              </PosCard>
              <PosButton kind="soft" disabled={!quote || lines.length === 0 || quote.lines.every((l) => l.prepaid)} onClick={() => setModal({ kind: "promo" })}>
                {tr("pos.apply_promo")}
              </PosButton>
              <PosPay label={issue ? tr("pos.issue_paid") : tr("pos.pay_total", { total: formatMoney(quote?.due ?? 0) })} disabled={!quote || lines.length === 0 || stopped !== null} onClick={payNow}>
                {/* Поля — над способами: кнопки остаются на месте (замечание 533). */}
                {sale.waiting.length > 0 && <PosNote small>{tr("pos.discount_sign_later")}</PosNote>}
                {pay === "mixed" && (
                  <div className="uk-rmk__mixed">
                    <PosField
                      label={tr("common.in_cash")}
                      size={44}
                      money
                      value={part}
                      error={partBad ? tr("pos.mixed_enter_cash") : null}
                      onChange={(e) => {
                        setPart(e.target.value);
                        setPartAsked(false);
                      }}
                    />
                    <PosField label={tr("common.by_card")} size={44} readOnly value={quote?.card_rest != null ? formatMoney(quote.terminal) : tr("pos.the_rest")} />
                  </div>
                )}
                <PosPayMethods
                  value={pay}
                  onChange={pickPay}
                  off={payOff}
                  options={[
                    ["cash", tr("common.cash"), "F9"],
                    ["card", tr("common.card"), "F10"],
                    ["mixed", tr("common.mixed"), MIXED_KEY],
                  ] as const}
                />
              </PosPay>
            </PosFoot>
          </>
        }
        keys={
          <>
            {stopped === null && canReturn && <PosKey label={tr("common.return")} keyName="F3" tone="return" onClick={() => setModal({ kind: "find" })} />}
            <PosKey label={tr("pos.held_count", { held: held.length })} keyName="F4" onClick={() => setModal({ kind: "held" })} />
            <PosKey label={tr("common.history")} keyName="F7" onClick={() => setModal({ kind: "history" })} />
            {canCash && <PosKey label={tr("pos.cash_in_out")} keyName="F8" onClick={() => setModal({ kind: "cash" })} />}
          </>
        }
      />
      <SaleModals {...props} sale={sale} />
    </>
  );
}

/** Окна кассы: оплата, «Чек проведён», скидка, отложенные, история, возврат, внесение и изъятие, закрытие смены. */
/** Строки товаров в чеке и в возврате у телефона свои: со сдвигом, артикулами и фото. */
export interface PhoneLines {
  check: (l: CheckLineView) => ReactNode;
  back: (p: { line: CheckLineView; qty: number; max: number; onChange: (n: number) => void }) => ReactNode;
}

/** Удалить отложенный чек: вопрос на месте, а если роль подтверждает PIN-кодом — его окно (замечание 362, ADR-0092). */
export function DropHeld({ env, sale: { dropHeld, setDropHeld, askRemove, refresh, setToast, setNotice }, onDone }: { env: PosEnv; sale: SaleState; onDone?: () => void }) {
  const phone = usePhone() !== null;
  if (!dropHeld) return null;
  const text = tr("pos.delete_held_question", { total: formatMoney(dropHeld.total) });
  const gone = () => {
    setToast(tr("pos.held_deleted"));
    onDone?.();
  };
  if (askRemove)
    return (
      <PosActionConfirm
        group="remove_line"
        title={text}
        okLabel={tr("common.delete")}
        tone="close"
        onConfirm={async (by) => {
          await api.deleteHeld(env.session, dropHeld.id, confirmation(by));
          await refresh();
          setDropHeld(null);
          gone();
        }}
        onClose={() => setDropHeld(null)}
      />
    );
  return (
    <PosAsk
      danger={phone}
      text={text}
      okLabel={tr("common.delete")}
      noLabel={tr("kit.cancel")}
      onYes={() => {
        const id = dropHeld.id;
        setDropHeld(null);
        void api
          .deleteHeld(env.session, id)
          .then(refresh)
          .then(gone)
          .catch((e: unknown) => setNotice({ kind: "error", text: errText(env, e, tr("pos.held_delete_failed")) ?? "" }));
      }}
      onNo={() => setDropHeld(null)}
    />
  );
}

export function SaleModals({ env, pos, setPos, reasons, sale, payTop, phoneLines }: SaleProps & { sale: SaleState; /** Телефон выбирает способ в самом окне оплаты. */ payTop?: ReactNode; phoneLines?: PhoneLines }) {
  const {
    shift,
    rules,
    lines,
    setLines,
    quote,
    waiting,
    signed,
    sellWithout,
    birthday,
    setBirthday,
    checkId,
    customer,
    order,
    pay,
    modal,
    toast,
    setModal,
    setToast,
    setNoStock,
    can,
    partT,
    partBad,
    held,
    setDropHeld,
    look,
    payCheck,
    unsure,
    refresh,
    less,
    drop,
    hold,
    resume,
    view,
    total,
  } = sale;
  return (
    <>
      {modal?.kind === "pay" && quote && (
        <PayDialog
          env={env}
          method={pay}
          quote={quote}
          lines={lines}
          customerId={customer?.id ?? null}
          orderId={order?.id ?? null}
          birthday={birthday}
          part={partBad ? null : partT}
          rules={rules}
          top={payTop}
          onClose={() => setModal(null)}
          unsure={unsure !== null}
          onPaid={payCheck}
        />
      )}
      {modal?.kind === "done" && <DoneDialog env={env} look={look} check={modal.check} note={modal.note} onClose={() => setModal(null)} />}
      {modal?.kind === "sign" && waiting.length > 0 && <DiscountsSign env={env} checkId={checkId} orderId={order?.id ?? null} lines={waiting} onSigned={signed} onWithout={sellWithout} onClose={() => setModal(null)} />}
      {modal?.kind === "nostock" && quote && (
        <PosActionConfirm
          group="no_stock"
          title={tr("pos.not_in_stock")}
          text={tr("pos.sell_anyway", { s: quote.shortages.map((s) => tr("pos.stock_vs_check", { s: lineTitle(s), have: Math.max(s.have, 0), need: s.need }) + (s.reserved > 0 ? ` (${tr("orders.reserved_hint", { count: s.reserved }).toLowerCase()})` : "")).join("; ") })}
          okLabel={tr("pos.sell")}
          ask={{
            session: env.session,
            title: tr("staff.right_no_stock"),
            lines: quote.shortages.map((s) => ({ label: lineTitle(s), value: tr("ask.stock", { have: Math.max(s.have, 0), need: s.need }) })),
            amount: null,
            percent_bp: null,
          }}
          onConfirm={async (by) => {
            await api.approve(env.session, {
              check_id: checkId,
              kind: "no_stock",
              lines: quote.shortages.map((s) => ({ sku_id: s.sku_id, qty: s.need, discount: 0, discount_bp: null })),
              confirmation: confirmation(by),
              order_id: order?.id ?? null,
            });
            setNoStock(shortKey(quote));
            setModal({ kind: "pay" });
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "promo" && quote && (
        <PromoDialog
          quote={quote}
          canBirthday={can("pos.discount.birthday")}
          canManual={mayStart(env.me, "discount")}
          onBirthday={() => {
            setBirthday(true);
            setModal(null);
          }}
          onManual={(sku) => setModal({ kind: "discount", sku })}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "remove" && (
        <PosActionConfirm
          group="remove_line"
          title={tr(modal.one ? "pos.less_line_question" : "pos.remove_line_question")}
          text={((v) => (v ? lineTitle(v) : ""))(view(modal.sku))}
          okLabel={tr(modal.one ? "pos.less_line_ok" : "kit.remove")}
          tone="close"
          ask={{ session: env.session, title: tr("ask.remove_line"), lines: ((v) => (v ? [{ label: lineTitle(v), value: formatMoney(v.amount) }] : []))(view(modal.sku)), amount: null, percent_bp: null }}
          onConfirm={async (by) => {
            const all = lines.find((x) => x.sku_id === modal.sku)?.qty ?? 0;
            await api.removeLine(env.session, { check_id: checkId, sku_id: modal.sku, qty: modal.one ? 1 : all, confirmation: confirmation(by) });
            if (modal.one) less(modal.sku);
            else drop(modal.sku);
            setModal(null);
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "discount" && (
        <DiscountDialog
          env={env}
          lines={lines}
          customerId={customer?.id ?? null}
          orderId={order?.id ?? null}
          birthday={birthday}
          sku={modal.sku}
          name={((v) => (v ? lineTitle(v) : ""))(view(modal.sku))}
          rules={rules}
          onClose={() => setModal(null)}
          onRemove={() => {
            setLines((ls) => ls.map((x) => (x.sku_id === modal.sku ? { ...x, discount: 0 } : x)));
            setModal(null);
          }}
          onApply={(amount) => {
            setLines((ls) => ls.map((x) => (x.sku_id === modal.sku ? { ...x, discount: amount } : x)));
            setModal(null);
          }}
        />
      )}
      {modal?.kind === "held" && (
        <PosModal view title={tr("pos.held_checks")} width={640} onClose={() => setModal(null)}>
          <PosNote>{tr("pos.held_checks_hint")}</PosNote>
          <PosButton kind="go" disabled={lines.length === 0} onClick={() => void hold()}>
            {tr("pos.hold_current")}{formatMoney(total)})
          </PosButton>
          {held.length === 0 ? (
            <PosNote small>{tr("pos.no_held_checks")}</PosNote>
          ) : (
            held.map((h) => (
              <PosItem
                key={h.id}
                title={tr("pos.held_at", { at: hhmm(h.at), total: formatMoney(h.total) })}
                sub={`${h.items} ${plural(h.items, PAIR_FORMS)}${tr("pos.held_by", { cashier: h.cashier })}${h.seller ? tr("pos.seller_suffix", { seller: h.seller }) : ""}`}
                action={
                  <>
                    {/* Удалить отложенный — с подтверждением (замечание 362). */}
                    <PosButton kind="plain" onClick={() => setDropHeld(h)}>
                      {tr("common.delete")}
                    </PosButton>
                    <PosButton kind="soft" onClick={() => void resume(h)}>
                      {tr("pos.continue")}
                    </PosButton>
                  </>
                }
              />
            ))
          )}
          <DropHeld env={env} sale={sale} />
        </PosModal>
      )}
      {modal?.kind === "find" && <FindCheckDialog env={env} onOpen={(c) => setModal({ kind: "return", check: c })} onClose={() => setModal(null)} />}
      {modal?.kind === "history" && <HistoryDialog env={env} pos={pos} onOpen={(id) => setModal({ kind: "check", id, back: true })} onClose={() => setModal(null)} />}
      {modal?.kind === "check" && (
        <CheckDialog
          env={env}
          id={modal.id}
          onBack={modal.back ? () => setModal({ kind: "history" }) : undefined}
          onOpen={(id) => setModal({ kind: "check", id, back: modal.back })}
          onReturn={(c) => setModal({ kind: "return", check: c })}
          line={phoneLines?.check}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "return" && (
        <ReturnDialog
          env={env}
          check={modal.check}
          reasons={reasons.filter((r) => r.operation === "return")}
          line={phoneLines?.back}
          onClose={() => setModal(null)}
          onDone={async (c) => {
            await refresh();
            setModal({ kind: "done", check: c });
          }}
        />
      )}
      {modal?.kind === "cash" && (
        <CashDialog
          env={env}
          op={modal.op}
          drawer={shift?.cash_now ?? 0}
          rules={rules}
          reasons={reasons}
          onClose={() => {
            setModal(null);
            // Операция могла пройти, хотя ответ не пришёл (замечание 1101): наличные в кассе — заново.
            void refresh().catch(() => undefined);
          }}
          onDone={(p, text) => {
            setPos(p);
            setModal(null);
            setToast(text);
          }}
        />
      )}
      {modal?.kind === "close" && <CloseDialog env={env} last={modal.last} staff={pos.staff} reasons={reasons} rules={rules} onClose={() => setModal(null)} onClosed={(r) => {
            // Закрывший остаётся в программе и попадает на «Главную» (ADR-0113); замок — по настройке магазина.
            if (env.me.security.lock_after_shift) return env.onLock(tr("pos.locked_after_shift"));
            setModal(null);
            showNotice(tr("pos.shift_closed_no", { shift: noText(r.shift.number) }));
            const next = defaultSection(env.me.menu.map((m) => m.section));
            if (next && next !== "pos") window.location.hash = `#/${next}`;
            else void refresh();
          }}
        />}
      {modal?.kind === "report" && <ReportDialog env={env} onClose={() => setModal(null)} />}
      {toast && <PosToast message={toast} onDone={() => setToast(null)} />}
    </>
  );
}

/** Ближайшие купюры от суммы: 1 000, 5 000, 10 000, 20 000 ₸ вверх — подсказки, не расчёт (замечание 268). */
function billsFor(amount: number): [string, string][] {
  const out: number[] = [];
  for (const step of [100_000, 500_000, 1_000_000, 2_000_000]) {
    const v = Math.ceil(amount / step) * step;
    if (v > amount && !out.includes(v)) out.push(v);
  }
  // Значение поля — с пробелами разрядов, как при наборе (замечание 318).
  return [[numberText(String(amount / 100).replace(".", ",")), tr("pos.exact_cash")], ...out.slice(0, 3).map((v): [string, string] => [numberText(String(v / 100)), formatMoney(v)])];
}

/**
 * Оплата (в макете окна нет — кассовый вид, ADR-0041): наличные — получено, быстрые суммы, сдача; карта — терминал;
 * смешанная — наличная часть из правой колонки, остаток картой. Суммы и сдачу считает сервер. Enter — провести.
 */
function PayDialog({
  env,
  method,
  quote,
  lines,
  customerId,
  orderId,
  birthday,
  part,
  rules,
  top,
  unsure,
  onClose,
  onPaid,
}: {
  env: PosEnv;
  method: Pay;
  quote: QuoteView;
  lines: CartLineInput[];
  customerId: string | null;
  orderId: string | null;
  birthday: boolean;
  part: number | null;
  rules: ReturnType<typeof moneyRules>;
  top?: ReactNode;
  /** Ответ на оплату не пришёл, касса узнаёт, прошла ли она (замечание 1101). */
  unsure: boolean;
  onClose: () => void;
  onPaid: (pays: { method: string; amount: number; cash_given: number | null }[]) => Promise<void>;
}) {
  const [given, setGiven] = useState("");
  const [calc, setCalc] = useState<(QuoteView & { part: number | null }) | null>(null);
  /** `calc` — расчёт сдачи не удался: уходит со следующим расчётом. Отказ в самой оплате остаётся, пока его не прочитали
   *  и не изменили сумму: запоздавший расчёт его не стирает (замечание 1130). */
  const [error, setErrorAs] = useState<{ text: string; calc: boolean } | null>(null);
  const setError = (text: string | null) => setErrorAs(text === null ? null : { text, calc: false });
  const [busy, setBusy] = useState(false);
  /** Расчёт не дошёл до сервера — повторять, пока связь не вернётся: ошибка уходит сама (замечание 1115). */
  const [again, setAgain] = useState(0);
  const phone = usePhone() !== null;
  // Узнали, что оплата не прошла, — провести её можно снова.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current && !unsure) setError(null);
    asked.current = unsure;
  }, [unsure]);
  const givenT = given.trim() ? parseMoneyField(given, rules) : null;
  const cashDue = method === "mixed" ? (part ?? 0) : quote.total;
  useEffect(() => {
    if (method === "card") return;
    let live = true;
    let retry = 0;
    const t = window.setTimeout(() => {
      api
        .quote(env.session, lines, { cash_given: givenT, cash_part: method === "mixed" ? part : null, customer_id: customerId, birthday, order_id: orderId })
        .then((q) => {
          if (!live) return;
          setCalc({ ...q, part });
          // Ошибка пересчёта для недонабранной суммы не остаётся после исправления (замечание 316).
          setErrorAs((x) => (x?.calc ? null : x));
        })
        .catch((e: unknown) => {
          // «Получено меньше» — только по «Провести оплату», не пока сумма набирается.
          if (!live || (e instanceof RequestError && e.status === 422)) return;
          setErrorAs((x) => (x && !x.calc ? x : { text: errText(env, e, tr("pos.calc_failed")) ?? "", calc: true }));
          if (e instanceof RequestError && e.offline) retry = window.setTimeout(() => setAgain((n) => n + 1), 2_000);
        });
    }, 100);
    return () => {
      live = false;
      window.clearTimeout(t);
      window.clearTimeout(retry);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [givenT, method, part, again]);
  // Остаток картой ещё считает сервер — проводить рано.
  const rest = part !== null && calc?.part === part ? calc.card_rest : null;
  const wait = busy || (method === "mixed" && rest === null);
  const submit = async () => {
    if (wait) return;
    if (given.trim() && givenT === null) return setError(tr("pos.received_number"));
    if (givenT !== null && givenT < cashDue) return setError(tr("pos.received_less", { cashDue: formatMoney(cashDue) }));
    setBusy(true);
    setError(null);
    try {
      if (method === "card") await onPaid([{ method: "card", amount: quote.total, cash_given: null }]);
      else if (method === "cash") await onPaid([{ method: "cash", amount: quote.total, cash_given: givenT }]);
      else {
        if (part === null || rest === null) throw new RequestError(422, "validation", tr("pos.enter_cash_part"));
        await onPaid([
          ...(part > 0 ? [{ method: "cash", amount: part, cash_given: givenT }] : []),
          ...(rest > 0 ? [{ method: "card", amount: rest, cash_given: null }] : []),
        ]);
      }
    } catch (e) {
      setError(errText(env, e, tr("pos.payment_failed")));
    } finally {
      setBusy(false);
    }
  };
  useEnter(() => void submit());
  const title = method === "card" ? tr("pos.card_payment") : method === "cash" ? tr("pos.cash_payment") : tr("pos.mixed_payment");
  const paid = quote.order?.paid ? quote.order : null;
  const issue = isPrepaid(quote);
  const change = <PosTotal small label={tr("pos.change")} value={givenT !== null && calc?.change != null ? formatMoney(calc.change) : "—"} />;
  return (
    <PosModal title={issue && paid ? tr("pos.issue_order", { no: noText(paid.number) }) : `${title} · ${formatMoney(quote.due)}`} width={480} noScan onClose={onClose}>
      {top}
      {/* Деньги за заказ уже получены: на терминале — только то, что сверх него (замечание 526). */}
      {paid && <PosNote>{tr("pos.order_prepaid", { no: noText(paid.number), sum: formatMoney(paid.total) })}</PosNote>}
      {issue && <PosNote>{tr("pos.no_terminal")}</PosNote>}
      {method === "card" && !issue && <PosNote>{tr("pos.pay_on_terminal")} {formatMoney(quote.terminal)}.</PosNote>}
      {method === "mixed" && (
        <>
          <PosRow label={tr("common.in_cash")} value={formatMoney(part ?? 0)} strong />
          <PosRow label={tr("pos.card_on_terminal")} value={rest !== null && calc ? formatMoney(calc.terminal) : "…"} strong />
        </>
      )}
      {method !== "card" && (
        <>
          <PosField
            label={tr("pos.received_from_customer")}
            money
            value={given}
            error={error?.text}
            onChange={(e) => {
              setGiven(e.target.value);
              setError(null);
            }}
          />
          <PosBills
            options={billsFor(cashDue)}
            onPick={(v) => {
              setGiven(v);
              setError(null);
            }}
          />
          <PosPad
            value={given}
            onChange={(v) => {
              setGiven(v);
              setError(null);
            }}
          />
          {!phone && change}
        </>
      )}
      {method === "card" && <PosError>{error?.text}</PosError>}
      <div className="uk-rmk__actions">
        {/* Телефон: сдача над кнопкой видна и при открытой клавиатуре; назад — стрелкой страницы. */}
        {phone && method !== "card" && change}
        {!phone && (
          <PosButton kind="plain" onClick={onClose}>
            {tr("kit.cancel")}
          </PosButton>
        )}
        <PosButton kind="go" disabled={wait} onClick={() => void submit()}>
          {busy ? tr("pos.paying") : issue ? tr("pos.issue") : tr("pos.make_payment")}
        </PosButton>
      </div>
    </PosModal>
  );
}

/**
 * «Чек проведён» (в макете окна нет — кассовый вид): итог, получено, сдача крупно; № фискального чека внешней кассы —
 * только цифры (замечание 289); «Печать», «Отправить в WhatsApp», «Готово» (Enter).
 */
function DoneDialog({ env, look, check, note, onClose }: { env: PosEnv; look: ReceiptLook | null; check: CheckView; note?: string; onClose: () => void }) {
  const after = prefs.afterPay();
  const mobile = usePhone() !== null;
  const [fiscal, setFiscal] = useState(check.fiscal_number ?? "");
  const [fiscalErr, setFiscalErr] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  const [phone, setPhone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ret = check.kind === "return";
  const given = check.payments.find((p) => p.cash_given !== null)?.cash_given ?? null;
  const finish = async () => {
    try {
      if ((check.fiscal_number ?? "") !== fiscal.trim()) await api.setFiscal(env.session, check.id, fiscal.trim() || null);
      onClose();
    } catch (e) {
      setError(errText(env, e, tr("pos.fiscal_save_failed")));
    }
  };
  const print = async () => {
    setPrinting(true);
    setError(null);
    const err = await printReceipt(() => setPrinting(false));
    setPrinting(false);
    if (err) setError(err);
  };
  // Печатать — когда загрузились адрес, логотип и текст чека (замечание 559), один раз.
  const ready = look !== null;
  const auto = useRef(after === "print");
  useEffect(() => {
    if (!ready || !auto.current) return;
    auto.current = false;
    void print();
  }, [ready]);
  useEnter(() => void finish(), phone === null);
  const text = [
    env.me.store_name,
    `${ret ? tr("common.return") : tr("kit.check")} № ${checkNo(check.kind, check.number)} · ${formatDateTime(check.at)}`,
    ...check.lines.map((l) => `${lineTitle(l)} — ${l.qty} × ${formatMoney(l.price)} = ${formatMoney(l.amount)}`),
    tr("pos.total_sum", { total: formatMoney(check.total) }),
  ].join("\n");
  return (
    <PosModal view title={tr("pos.check_posted", { ret: ret ? tr("common.return") : tr("kit.check"), check: checkNo(check.kind, check.number) })} width={520} onClose={() => void finish()}>
      {note && <PosNote>{note}</PosNote>}
      <PosRow label={ret ? tr("pos.to_return") : tr("kit.total")} value={formatMoney(check.total)} strong />
      {check.payments.length > 1 && check.payments.map((p) => <PosRow key={p.method} label={p.method === "cash" ? tr("common.in_cash") : tr("common.by_card")} value={formatMoney(p.amount)} />)}
      {given !== null && <PosRow label={tr("pos.received")} value={formatMoney(given)} />}
      {check.change > 0 && <PosTotal small label={tr("pos.change")} value={formatMoney(check.change)} />}
      <PosField
        label={tr("pos.fiscal_no_optional")}
        size={48}
        inputMode="numeric"
        maxLength={30}
        value={fiscal}
        error={fiscalErr}
        onChange={(e) => {
          const raw = e.target.value;
          setFiscalErr(/\D/.test(raw) ? tr("pos.fiscal_no_digits") : null);
          setFiscal(raw.replace(/\D/g, ""));
        }}
      />
      {phone !== null && (
        <PosField
          label={tr("pos.customer_phone")}
          size={48}
          inputMode="tel"
          placeholder={PHONE_PLACEHOLDER}
          autoFocus
          value={phone}
          onChange={(e) => {
            setPhone(e.target.value);
            setError(null);
          }}
        />
      )}
      <PosError>{error}</PosError>
      <div className="uk-rmk__actions">
        <PosButton kind={after === "print" ? "go" : "plain"} disabled={printing || !ready} onClick={() => void print()}>
          {/* После ошибки печати — та же «Печать», не «Повторить» (замечание 367). */}
          {tr(mobile ? "kit.share" : "kit.print")}
        </PosButton>
        <PosButton
          kind="plain"
          onClick={() => {
            if (phone === null) return setPhone("");
            const digits = phone.replace(/\D/g, "").replace(/^8/, "7");
            if (digits.length < 11) return setError(tr("pos.enter_full_phone"));
            void openWhatsApp(digits, text).catch(() => setError(tr("pos.whatsapp_open_failed")));
          }}
        >
          {tr(mobile ? (phone === null ? "pos.whatsapp" : "kit.send") : "pos.send_whatsapp")}
        </PosButton>
        <PosButton kind={after === "print" ? "plain" : "go"} onClick={() => void finish()}>
          {tr("common.done")}
        </PosButton>
      </div>
      <PrintArea className="uk-print-area--receipt">
        <CheckTape check={check} store={env.me.store_name} look={look} fiscal={fiscal} />
        {/* Возврат: вторая лента — для магазина («Настройки › Печать», ТЗ 10.3). */}
        {ret && look?.settings.return_copy && <CheckTape check={check} store={env.me.store_name} look={look} copy fiscal={fiscal} />}
      </PrintArea>
    </PosModal>
  );
}

/** Сколько скидок окно называет поимённо. */
const SIGN_SHOWN = 6;

/**
 * Скидки чека — одно подтверждение на все, перед оплатой (ADR-0142): список, кто выполняет и чей предел превышен. Без
 * подтверждения сервер чек не проводит.
 */
function DiscountsSign({ env, checkId, orderId, lines, onSigned, onWithout, onClose }: { env: PosEnv; checkId: string; orderId: string | null; lines: QuoteView["lines"]; onSigned: () => void; onWithout: () => void; onClose: () => void }) {
  // Код у роли выключен, а скидка всё же ждёт — она больше своего предела.
  const over = !useNeedsPin("discount");
  const sum = lines.reduce((n, l) => n + l.discount, 0);
  const full = lines.reduce((n, l) => n + l.price * l.qty, 0);
  const need = Math.max(...lines.map((l) => l.manual_bp));
  const rows = lines.slice(0, SIGN_SHOWN).map((l) => tr("pos.discount_confirm", { name: lineTitle(l), amount: formatMoney(l.discount) }));
  if (lines.length > SIGN_SHOWN) rows.push(tr("pos.discounts_more", { n: lines.length - SIGN_SHOWN }));
  if (lines.length > 1) rows.push(tr("pos.discounts_sum", { sum: formatMoney(sum) }));
  return (
    <PosActionConfirm
      group="discount"
      over={over}
      need={need}
      title={tr("pos.manual_discount")}
      text={rows.map((r, i) => (
        <Fragment key={i}>
          {i > 0 && <br />}
          {r}
        </Fragment>
      ))}
      okLabel={tr("kit.confirm")}
      ask={{
        session: env.session,
        title: tr("ask.discount"),
        lines: [
          { label: lines.length === 1 ? lineTitle(lines[0]) : tr("pos.discounts_goods", { n: lines.length }), value: formatMoney(full) },
          { label: tr("ask.with_discount"), value: formatMoney(full - sum) },
        ],
        amount: sum,
        percent_bp: need,
        without: { label: tr("ask.no_discount"), run: onWithout },
      }}
      onConfirm={async (by) => {
        await api.approve(env.session, {
          check_id: checkId,
          kind: "discount",
          lines: lines.map((l) => ({ sku_id: l.sku_id, qty: l.qty, discount: l.discount, discount_bp: null })),
          confirmation: confirmation(by),
          order_id: orderId,
        });
        onSigned();
      }}
      onClose={onClose}
    />
  );
}

/** Ручная скидка на строку — суммой или процентом (замечание 278), применённую можно изменить и убрать (425). Ставится сразу, подтверждают её перед оплатой. */
function DiscountDialog({
  env,
  lines,
  customerId,
  orderId,
  birthday,
  sku,
  name,
  rules,
  onClose,
  onRemove,
  onApply,
}: {
  env: PosEnv;
  lines: CartLineInput[];
  customerId: string | null;
  orderId: string | null;
  birthday: boolean;
  sku: string;
  name: string;
  rules: ReturnType<typeof moneyRules>;
  onClose: () => void;
  /** Убрать применённую скидку: сумма чека становится полной. */
  onRemove: () => void;
  onApply: (amount: number) => void;
}) {
  const applied = lines.find((x) => x.sku_id === sku)?.discount ?? 0;
  const phone = usePhone() !== null;
  // Телефон: сначала проценты готовыми кнопками; сумма — когда скидка уже дана суммой.
  const [how, setHow] = useState<"sum" | "pct">(phone && applied === 0 ? "pct" : "sum");
  /** Нажали готовую скидку — применить, как только сервер её посчитает. */
  const quick = useRef(false);
  const [value, setValue] = useState(applied > 0 ? numberText(String(applied / 100).replace(".", ",")) : "");
  const [err, setErr] = useState<string | null>(null);
  const [amount, setAmount] = useState<number | null>(null);
  // «Применить» нажали раньше, чем сервер посчитал скидку: она применится с ответом (замечание 445).
  const [wait, setWait] = useState(false);
  const parsed = (): CartLineInput | null => {
    const t = value.trim();
    if (how === "sum") {
      const v = parseMoneyField(t, rules);
      return v === null || v <= 0 ? null : { sku_id: sku, qty: 0, discount: v };
    }
    const m = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(t);
    if (!m) return null;
    const bp = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
    return bp <= 0 || bp > 10000 ? null : { sku_id: sku, qty: 0, discount: 0, discount_bp: bp };
  };
  // Сумма скидки — от сервера: и для процента (округление по «Числам»), и для проверки «не больше суммы строки».
  useEffect(() => {
    setAmount(null);
    setWait(quick.current);
    quick.current = false;
    const p = parsed();
    if (!value.trim()) return;
    if (!p) {
      setErr(how === "sum" ? tr("pos.enter_discount_sum") : tr("pos.percent_range"));
      return;
    }
    let live = true;
    const t = window.setTimeout(() => {
      api
        .quote(
          env.session,
          lines.map((x) => (x.sku_id === sku ? { ...p, qty: x.qty } : { sku_id: x.sku_id, qty: x.qty, discount: x.discount })),
          { customer_id: customerId, birthday, order_id: orderId },
        )
        .then((q) => {
          if (!live) return;
          const line = q.lines.find((x) => x.sku_id === sku);
          // Действует наибольшая скидка: меньше акции — применять незачем (ADR-0065).
          if (line?.promo_name && line.manual <= line.discount) {
            setWait(false);
            return setErr(tr("pos.promo_larger", { name: line.promo_name, sum: formatMoney(line.discount) }));
          }
          setAmount(line?.manual ?? null);
          setErr(null);
        })
        .catch((e: unknown) => {
          if (!live) return;
          setWait(false);
          setErr(errText(env, e, tr("pos.discount_invalid")) ?? tr("pos.discount_invalid"));
        });
    }, 150);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, how]);
  useEffect(() => {
    if (!wait || amount === null) return;
    setWait(false);
    if (amount > 0) onApply(amount);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wait, amount]);
  const next = () => {
    if (amount === null && !err && parsed()) return setWait(true);
    if (amount === null || amount <= 0) return setErr(err ?? (how === "sum" ? tr("pos.enter_discount_sum") : tr("pos.enter_discount_percent")));
    onApply(amount);
  };
  useEnter(next);
  return (
    <PosModal title={phone ? tr("kit.discount") : tr("pos.discount_for", { name })} width={480} onClose={onClose}>
      <PosChoice
        label={tr("kit.discount")}
        value={how}
        onChange={(h) => {
          setHow(h);
          setValue("");
          setErr(null);
        }}
        options={[
          ["sum", tr("pos.by_sum")],
          ["pct", tr("pos.by_percent")],
        ] as const}
      />
      {phone && how === "pct" && (
        <PosBills
          options={["5", "10", "15", "20"].map((v) => [v, `${v}\u00a0%`] as const)}
          onPick={(v) => {
            setErr(null);
            // То же число уже посчитано — применить сразу: пересчёта не будет.
            if (v === value) return next();
            quick.current = true;
            setValue(v);
          }}
        />
      )}
      <PosField
        label={how === "sum" ? tr("pos.line_discount_sum") : tr("pos.line_discount_percent")}
        money
        value={value}
        error={err}
        onChange={(e) => {
          setValue(e.target.value);
          setErr(null);
        }}
      />
      <PosRow label={tr("pos.line_discount")} value={amount !== null && amount > 0 ? formatMoney(amount) : "—"} strong />
      <div className="uk-rmk__actions">
        {applied > 0 && (
          <PosButton kind="plain" onClick={onRemove}>
            {tr("pos.remove_discount")}
          </PosButton>
        )}
        <PosButton kind="go" onClick={next}>
          {tr("pos.apply")}
        </PosButton>
      </div>
    </PosModal>
  );
}

/**
 * «Акции к чеку» (макет RMK): что применилось само, «День рождения» с проверками галочками и ручная скидка на товар.
 * Условия и суммы — от сервера.
 */
function PromoDialog({ quote, canBirthday, canManual, onBirthday, onManual, onClose }: { quote: QuoteView; canBirthday: boolean; canManual: boolean; onBirthday: () => void; onManual: (sku: string) => void; onClose: () => void }) {
  const b = quote.birthday;
  // На телефоне скидку на товар дают в его строке.
  const phone = usePhone() !== null;
  const auto = quote.promos.filter((p) => p.id !== b?.promo_id);
  return (
    <PosModal title={tr("pos.promos_for_check")} width={560} onClose={onClose}>
      <PosLabel>{tr("pos.applied_auto")}</PosLabel>
      {auto.length === 0 && <PosNote small>{tr("pos.no_auto_promos")}</PosNote>}
      {auto.map((p) => (
        <PosPromo key={p.id} name={p.name} note={`${tr("pos.promo_auto")} · −${formatMoney(p.discount)}`} />
      ))}
      {((b && canBirthday) || (canManual && !phone)) && <PosLabel>{tr("pos.apply_by_hand")}</PosLabel>}
      {b && canBirthday && (
        <>
          <PosItem title={`${b.name} · −${formatPercentBp(b.percent_bp)}`} sub={tr("pos.birthday_rules", { days: b.window_days })} />
          {b.customer ? (
            <PosChecks
              items={[
                { ok: b.in_window, text: tr("pos.birthday_in_window", { days: b.window_days }) },
                { ok: b.signed_up, text: tr("pos.birthday_signed_up", { days: b.signup_days }) },
                { ok: b.unused, text: tr("pos.birthday_unused") },
              ]}
            />
          ) : (
            <PosNote small>{tr("pos.birthday_needs_customer")}</PosNote>
          )}
          {!b.applied && (
            <PosButton kind="go" disabled={!b.available} onClick={onBirthday}>
              {tr("pos.apply")}
            </PosButton>
          )}
        </>
      )}
      {canManual && phone && <PosNote small>{tr("pos.manual_discount_phone")}</PosNote>}
      {canManual && !phone && (
        <>
          <PosNote small>{tr("pos.manual_discount_hint")}</PosNote>
          {quote.lines.filter((l) => !l.prepaid).map((l) => (
            <PosItem key={l.sku_id} title={lineTitle(l)} sub={`${l.qty} × ${formatMoney(l.price)}`} onOpen={() => onManual(l.sku_id)} />
          ))}
        </>
      )}
      <PosNote small>{tr("pos.discounts_not_summed")}</PosNote>
    </PosModal>
  );
}

/** История смены (макет RMK, окно 900 px): поиск, итоги плашками, таблица со столбцом «Оплата» (замечание 284). */
function HistoryDialog({ env, pos, onOpen, onClose }: { env: PosEnv; pos: PosState; onOpen: (id: string) => void; onClose: () => void }) {
  const [list, setList] = useState<CheckSummary[] | null>(null);
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api
      .shiftChecks(env.session)
      .then(setList)
      .catch((e: unknown) => setError(errText(env, e, tr("common.checks_load_failed"))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const s = pos.shift;
  const returns = list?.filter((c) => c.kind === "return").length ?? 0;
  const digits = q.replace(/\D/g, "");
  const rows = (list ?? []).filter((c) => !digits || CHECK_CODE.test(digits) || noHas(c.number, q));
  const cols: Column<CheckSummary>[] = [
    { key: "time", title: tr("common.time"), render: (c) => hhmm(c.at) },
    { key: "no", title: tr("kit.check"), render: (c) => <b>№ {checkNo(c.kind, c.number)}</b> },
    { key: "type", title: tr("common.kind"), render: (c) => <StatusPill kind={c.kind === "return" ? "warn" : "ok"}>{c.kind === "return" ? tr("common.return") : tr("common.sale")}</StatusPill> },
    { key: "items", title: tr("pos.positions"), align: "right", render: (c) => String(c.items) },
    { key: "pay", title: tr("common.payment"), render: (c) => PAY_TEXT[c.pay] ?? "—" },
    { key: "sum", title: tr("kit.sum"), align: "right", render: (c) => <b>{c.kind === "return" ? `−${formatMoney(c.total)}` : formatMoney(c.total)}</b> },
  ];
  return (
    <PosModal view title={tr("pos.shift_check_history")} width={900} onClose={onClose}>
      <PosField
        label={tr("pos.find_check")}
        hideLabel
        size={48}
        type="search"
        placeholder={tr("pos.check_no_or_scan")}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          if (CHECK_CODE.test(digits))
            void api
              .checkByCode(env.session, digits)
              .then((c) => onOpen(c.id))
              .catch(() => setError(tr("pos.check_by_code_not_found", { code: digits })));
          else if (rows.length === 1) onOpen(rows[0].id);
        }}
      />
      {s && (
        <div className="uk-rmk__stats">
          <PosStat tone="sale" label={tr("pos.sales_count", { salesCount: s.sales_count, CHECKFORMS: plural(s.sales_count, CHECK_FORMS) })} value={formatMoney(s.sales_total)} />
          <PosStat tone="return" label={tr("pos.returns_count", { returns, CHECKFORMS: plural(returns, CHECK_FORMS) })} value={s.returns_total > 0 ? `−${formatMoney(s.returns_total)}` : formatMoney(0)} />
          <PosStat label={tr("pos.shift_total")} value={formatMoney(s.sales_total - s.returns_total)} />
        </div>
      )}
      {error && <PosError>{error}</PosError>}
      {!list ? (
        <Skeleton />
      ) : list.length === 0 ? (
        <PosNote>{tr("pos.no_shift_checks")}</PosNote>
      ) : rows.length === 0 ? (
        <PosNote>{tr("pos.check_no_not_found")}</PosNote>
      ) : (
        <DataTable caption={tr("common.shift_checks")} columns={cols} rows={rows} rowKey={(c) => c.id} onRowClick={(c) => onOpen(c.id)} rowLabel={(c) => `${c.kind === "return" ? tr("common.return") : tr("kit.check")} № ${checkNo(c.kind, c.number)}`} />
      )}
    </PosModal>
  );
}

/**
 * Чек (макет RMK, окно 640 px): «‹ История», вид, дата без секунд, продавец, кассир; строки; оплата с «получено / сдача»;
 * связанные возвраты (замечание 287); «Печать копии», «Оформить возврат».
 */
function CheckDialog({
  env,
  id,
  onBack,
  onOpen,
  onReturn,
  onClose,
  line,
}: {
  env: PosEnv;
  id: string;
  line?: PhoneLines["check"];
  onBack?: () => void;
  onOpen: (id: string) => void;
  onReturn: (c: CheckView) => void;
  onClose: () => void;
}) {
  const [look] = useReceiptLook(env.session);
  const [c, setC] = useState<CheckView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    setC(null);
    api
      .posCheck(env.session, id)
      .then(setC)
      .catch((e: unknown) => setError(errText(env, e, tr("pos.check_open_failed"))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  const ret = c?.kind === "return";
  const returnable = c && !ret && mayStart(env.me, "return") && c.lines.some((l) => l.qty > l.returned_qty);
  const cols: Column<CheckLineView>[] = [
    {
      key: "name",
      title: tr("kit.product"),
      wrap: true,
      render: (l) => (
        <span className="uk-rmk__item">
          <b>{lineTitle(l)}</b>
          {l.discount > 0 && <small>{[`${tr("pos.discount_word")} ${formatMoney(l.discount)}`, promoText(l)].filter(Boolean).join(" · ")}</small>}
          {l.returned_qty > 0 && <small>{tr("pos.returned_word")} {l.returned_qty}</small>}
        </span>
      ),
    },
    { key: "qty", title: tr("kit.quantity"), align: "right", render: (l) => String(l.qty) },
    { key: "price", title: tr("kit.price"), align: "right", render: (l) => formatMoney(l.price) },
    { key: "sum", title: tr("kit.sum"), align: "right", render: (l) => <b>{formatMoney(l.amount)}</b> },
  ];
  return (
    <PosModal
      view
      title={c ? `${ret ? tr("common.return") : tr("kit.check")} № ${checkNo(c.kind, c.number)}` : tr("kit.check")}
      width={640}
      onClose={onClose}
      head={
        onBack && (
          <PosButton kind="plain" small onClick={onBack}>
            {tr("pos.back_history")}
          </PosButton>
        )
      }
    >
      {error && <PosError>{error}</PosError>}
      {!c ? (
        !error && <Skeleton />
      ) : (
        <>
          <PosMeta
            items={[
              ret ? tr("pos.return_for_check", { originalNumber: noText(c.original_number) }) : tr("common.sale"),
              formatDateTime(c.at),
              ...(c.seller ? [c.shared ? c.seller : tr("pos.seller_named", { p: c.seller })] : []),
              ...(c.customer ? [tr("pos.customer_named", { name: c.customer.name ?? tr("customers.erased") })] : []),
              tr("pos.cashier_named", { cashier: c.cashier }),
              tr("pos.device_named", { device: c.device }),
              ...(c.return_reason ? [tr("pos.reason_named", { returnReason: c.return_reason })] : []),
            ]}
          />
          {line ? <section aria-label={tr("pos.check_lines")}>{c.lines.map(line)}</section> : <DataTable caption={tr("pos.check_lines")} columns={cols} rows={c.lines} rowKey={(l) => l.id} />}
          {c.payments.map((p) => (
            <PosRow
              key={p.method}
              label={p.method === "cash" ? tr("pos.cash_with_change", { change: p.cash_given ? tr("pos.received_change", { cashGiven: formatMoney(p.cash_given), change: p.change ? tr("pos.change_suffix", { change: formatMoney(p.change) }) : "" }) : "" }) : tr("common.by_card")}
              value={formatMoney(p.amount)}
            />
          ))}
          <PosTotal small label={tr("kit.total")} value={(ret ? "−" : "") + formatMoney(c.total)} />
          {c.fiscal_number && <PosNote small>{tr("pos.fiscal_check_label")} {c.fiscal_number}</PosNote>}
          {c.returns.map((r) => (
            <PosItem
              key={r.id}
              title={tr("pos.return_at", { r: checkNo("return", r.number), at: formatDateTime(r.at) })}
              sub={`−${formatMoney(r.total)}`}
              action={
                <PosButton kind="soft" onClick={() => onOpen(r.id)}>
                  {tr("kit.open")}
                </PosButton>
              }
            />
          ))}
          {ret && c.original_check_id && (
            <PosItem
              title={tr("pos.sale_check_no", { originalNumber: noText(c.original_number) })}
              action={
                <PosButton kind="soft" onClick={() => onOpen(c.original_check_id ?? "")}>
                  {tr("kit.open")}
                </PosButton>
              }
            />
          )}
          <div className="uk-rmk__actions">
            <PosButton
              kind="plain"
              disabled={printing}
              onClick={() => {
                setPrinting(true);
                setError(null);
                void printReceipt(() => setPrinting(false)).then((err) => {
                  setPrinting(false);
                  if (err) return setError(err);
                  // Копия — строкой в «Историю» чека (замечание 420).
                  void api.checkPrinted(env.session, c.id).catch(() => undefined);
                });
              }}
            >
              {tr(line ? "kit.share" : "pos.print_copy")}
            </PosButton>
            {returnable && (
              <PosButton kind="return" onClick={() => onReturn(c)}>
                {tr(line ? "common.return" : "pos.make_return")}
              </PosButton>
            )}
          </div>
          <PrintArea className="uk-print-area--receipt">
            <CheckTape check={c} store={env.me.store_name} look={look} copy />
          </PrintArea>
        </>
      )}
    </PosModal>
  );
}

/** Возврат по чеку: строки и количество (не больше проданного минус возвращённого), причина с «Другое», PIN. */
function ReturnDialog({
  env,
  check,
  reasons,
  line,
  onClose,
  onDone,
}: {
  env: PosEnv;
  check: CheckView;
  reasons: ReasonView[];
  line?: PhoneLines["back"];
  onClose: () => void;
  onDone: (c: CheckView) => Promise<void>;
}) {
  const open = check.lines.filter((l) => l.qty > l.returned_qty);
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries(open.map((l) => [l.id, l.qty - l.returned_qty])));
  const [reason, setReason] = useState("");
  const [text, setText] = useState("");
  const [ask, setAsk] = useState(false);
  const [errs, setErrs] = useState<{ items?: string; reason?: string; text?: string }>({});
  const [money, setMoney] = useState<ReturnQuote | null>(null);
  const id = useMemo(() => crypto.randomUUID(), []);
  const other = reasons.find((r) => r.id === reason)?.name === REASON_OTHER;
  // Сколько и чем вернуть — считает сервер, до подтверждения (замечание 417).
  useEffect(() => {
    const lines = Object.entries(qty).flatMap(([line_id, n]) => (n > 0 ? [{ line_id, qty: n }] : []));
    if (lines.length === 0) return setMoney({ total: 0, cash: 0, card: 0, in_till: null });
    let live = true;
    api
      .quoteReturn(env.session, { original_check_id: check.id, lines })
      .then((m) => live && setMoney(m))
      .catch((e: unknown) => live && setErrs((x) => ({ ...x, items: errText(env, e, tr("pos.calc_failed")) ?? undefined })));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qty]);
  const sum = money?.total ?? 0;
  const split = money !== null && money.cash > 0 && money.card > 0;
  const how = !money || split || sum === 0 ? "" : money.card > 0 ? tr("pos.to_card") : tr("pos.with_cash");
  const next = () => {
    if (!money) return;
    const e = {
      items: Object.values(qty).some((v) => v > 0) ? undefined : tr("pos.choose_return_items"),
      reason: reason ? undefined : tr("pos.choose_return_reason"),
      text: other && !text.trim() ? tr("common.write_reason") : undefined,
    };
    setErrs(e);
    // Наличных в кассе не хватает — сказать сразу, а не после PIN-кода (замечание 619).
    if (!e.items && money.in_till !== null && money.cash > money.in_till) {
      e.items = tr("pos.return_no_cash", { have: formatMoney(money.in_till), need: formatMoney(money.cash) });
      setErrs(e);
      return;
    }
    if (!e.items && !e.reason && !e.text) setAsk(true);
  };
  const splitText = split ? tr("pos.return_split", { cash: formatMoney(money.cash), card: formatMoney(money.card) }) : "";
  useEnter(next, !ask);
  if (ask)
    return (
      <PosActionConfirm
        group="return"
        over={env.me.return_max !== null && sum > env.me.return_max}
        need={sum}
        title={tr("pos.return_sum", { sum: formatMoney(sum), how }).trim()}
        text={[tr("pos.return_confirm", { check: noText(check.number) }), splitText].filter(Boolean).join(" ")}
        okLabel={tr("pos.do_return")}
        tone="return"
        ask={{
          session: env.session,
          title: tr("ask.return"),
          lines: [{ label: tr("ask.check"), value: noText(check.number) }, ...open.filter((l) => (qty[l.id] ?? 0) > 0).map((l) => ({ label: l.name, value: `${qty[l.id] ?? 0} × ${formatMoney(l.price)}` }))],
          amount: sum,
          percent_bp: null,
        }}
        onConfirm={async (by) => {
          const c = await api.returnCheck(env.session, {
            id,
            original_check_id: check.id,
            lines: open.filter((l) => (qty[l.id] ?? 0) > 0).map((l) => ({ line_id: l.id, qty: qty[l.id] ?? 0 })),
            reason_id: reason,
            reason_text: other ? text.trim() : null,
            confirmation: confirmation(by),
            fiscal_number: null,
          });
          await onDone(c);
        }}
        onClose={() => setAsk(false)}
      />
    );
  return (
    <PosModal title={tr("pos.return_for_check", { originalNumber: noText(check.number) })} width={640} onClose={onClose}>
      {open.length === 0 && <PosNote>{tr("pos.all_returned")}</PosNote>}
      {line && (
        <section aria-label={tr("common.goods")}>
          {open.map((l) =>
            line({
              line: l,
              qty: qty[l.id] ?? 0,
              max: l.qty - l.returned_qty,
              onChange: (v) => {
                setQty((x) => ({ ...x, [l.id]: v }));
                setErrs((x) => ({ ...x, items: undefined }));
              },
            }),
          )}
        </section>
      )}
      {!line && open.map((l) => (
        <PosItem
          key={l.id}
          title={lineTitle(l)}
          sub={tr("pos.sold_line", { qty: l.qty, returnedQty: l.returned_qty ? tr("pos.returned_suffix", { returnedQty: l.returned_qty }) : "", amount: formatMoney(l.amount) })}
          action={
            <PosQty
              label={tr("pos.return_line", { l: lineTitle(l) })}
              value={qty[l.id] ?? 0}
              max={l.qty - l.returned_qty}
              onChange={(v) => {
                setQty((x) => ({ ...x, [l.id]: v }));
                setErrs((x) => ({ ...x, items: undefined }));
              }}
            />
          }
        />
      ))}
      <PosError>{errs.items}</PosError>
      <PosLabel htmlFor="pos-ret-reason">{tr("common.return_reason")}</PosLabel>
      <PickList
        id="pos-ret-reason"
        label={tr("common.return_reason")}
        value={reason}
        placeholder={tr("kit.choose_reason")}
        options={reasonOptions(reasons)}
        invalid={Boolean(errs.reason)}
        onChange={(v) => {
          setReason(v);
          setErrs((x) => ({ ...x, reason: undefined }));
        }}
      />
      <PosError>{errs.reason}</PosError>
      {other && (
        <PosField
          label={tr("kit.own_words_reason")}
          size={44}
          maxLength={200}
          value={text}
          error={errs.text}
          onChange={(e) => {
            setText(e.target.value);
            setErrs((x) => ({ ...x, text: undefined }));
          }}
        />
      )}
      {check.payments.length > 1 && (
        <PosSlot show={split}>
          <PosNote>{splitText || "—"}</PosNote>
        </PosSlot>
      )}
      {((go) => (line ? <div className="uk-rmk__actions">{go}</div> : go))(
        <PosButton kind="return" disabled={open.length === 0 || !money} onClick={next}>
          {tr("pos.do_return")} {formatMoney(sum)} {how}
        </PosButton>,
      )}
    </PosModal>
  );
}

/** Причины операции: у исправления остатка — те же, что у расхождения на закрытии. */
type CashKind = "in" | "out" | "fix";
// Коротко, в одну строку (замечание 375).
const CASH_KINDS: [CashKind, string][] = [
  ["in", tr("pos.cash_in")],
  ["out", tr("pos.cash_out")],
  ["fix", tr("pos.cash_fix")],
];
const CASH_REASONS = { in: "cash_in", out: "cash_out", fix: "cash_diff" } as const;

/** Внесение, изъятие и «Исправить остаток» (макет RMK, окно 520 px; 1147, ADR-0114): выбор рядом, сумма 52 px, причина, примечание; проверки до PIN (277). */
function CashDialog({
  env,
  op,
  rules,
  reasons,
  drawer,
  onClose,
  onDone,
}: {
  /** Наличные в кассе сейчас (расчёт сервера) — изъять больше нельзя. */
  drawer: number;
  env: PosEnv;
  op?: "in" | "out";
  rules: ReturnType<typeof moneyRules>;
  reasons: ReasonView[];
  onClose: () => void;
  onDone: (p: PosState, text: string) => void;
}) {
  // Запрещённых сотруднику операций в выборе нет (ADR-0119).
  const kinds = CASH_KINDS.filter(([k]) => mayStart(env.me, k === "out" ? "cash_out" : "cash"));
  const [kind, setKind] = useState<CashKind>(op ?? kinds[0]?.[0] ?? "in");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [comment, setComment] = useState("");
  const [ask, setAsk] = useState(false);
  const [errs, setErrs] = useState<Record<string, string>>({});
  // Сменили операцию — курсор снова в сумме: набранное не теряется (замечание 1354). На телефоне цифры — на экране.
  const sum = useRef<HTMLInputElement>(null);
  const phone = usePhone();
  // Аванс или зарплата — кому выдали: сумма вычтется из «К выплате» (ADR-0070).
  const [payees, setPayees] = useState<CashPayees | null>(null);
  const [payee, setPayee] = useState("");
  useEffect(() => {
    api.cashPayees(env.session).then(setPayees, () => setPayees(null));
  }, [env.session]);
  const paysStaff = (p: CashPayees | null) => kind === "out" && Boolean(p?.reasons.includes(reason));
  const salary = paysStaff(payees);
  const id = useMemo(() => crypto.randomUUID(), []);
  const list = reasons.filter((r) => r.operation === CASH_REASONS[kind]);
  const other = list.find((r) => r.id === reason)?.name === REASON_OTHER;
  const v = parseMoneyField(amount, rules);
  // «Исправить остаток»: вводят посчитанное, разница с программой видна сразу (замечание 1147).
  const diff = kind === "fix" && v !== null ? v - drawer : null;
  const next = async () => {
    // Список ещё не пришёл — дождаться: иначе изъятие на зарплату ушло бы без сотрудника.
    let who = payees;
    if (kind === "out" && !who) {
      who = await api.cashPayees(env.session).catch(() => null);
      setPayees(who);
    }
    const e: Record<string, string> = {};
    if (kind === "fix") {
      if (v === null) e.amount = tr("pos.count_till");
      else if (v === drawer) e.amount = tr("pos.cash_fix_same");
    } else if (v === null || v <= 0) e.amount = tr("pos.enter_sum");
    else if (kind === "out" && v > drawer) e.amount = tr("pos.withdraw_max", { drawer: formatMoney(drawer) });
    if (!reason) e.reason = tr("kit.choose_reason");
    else if (other && !comment.trim()) e.comment = tr("pos.other_reason_note");
    if (paysStaff(who) && !payee) e.payee = tr("pos.choose_payee");
    setErrs(e);
    if (Object.keys(e).length === 0) setAsk(true);
  };
  useEnter(() => void next(), !ask);
  if (ask && v !== null)
    return (
      <PosActionConfirm
        group={kind === "out" ? "cash_out" : "cash"}
        title={diff !== null ? diffText(diff, tr("pos.surplus"), tr("pos.shortage")) : kind === "in" ? tr("pos.cash_in_sum", { v: formatMoney(v) }) : tr("pos.cash_out_sum", { v: formatMoney(v) })}
        okLabel={tr("common.post")}
        ask={kind === "fix" ? undefined : { session: env.session, title: tr(kind === "in" ? "pos.cash_in" : "pos.cash_out"), lines: [{ label: tr("kit.reason"), value: comment.trim() || (reasons.find((r) => r.id === reason)?.name ?? "") }], amount: v, percent_bp: null }}
        onConfirm={async (by) => {
          if (kind === "fix")
            return onDone(await api.cashFix(env.session, { id, counted: v, expected: drawer, reason_id: reason, comment: comment.trim() || null, confirmation: confirmation(by) }), tr("pos.cash_fix_done", { v: formatMoney(v) }));
          const p = await api.cashOp(env.session, { id, kind, amount: v, reason_id: reason, staff_id: salary ? payee : null, comment: comment.trim() || null, confirmation: confirmation(by) });
          onDone(p, kind === "in" ? tr("pos.cash_in_done", { v: formatMoney(v) }) : tr("pos.cash_out_done", { v: formatMoney(v) }));
        }}
        onClose={() => setAsk(false)}
      />
    );
  const clear = (k: string) => setErrs((e) => Object.fromEntries(Object.entries(e).filter(([x]) => x !== k)));
  return (
    <PosModal title={tr(op === "in" ? "pos.cash_in" : op === "out" ? "pos.cash_out" : "pos.cash_in_out")} width={640} onClose={onClose}>
      {!op && (
        <PosChoice
          label={tr("pos.operation")}
          value={kind}
          onChange={(k) => {
            setKind(k);
            setReason("");
            setErrs({});
            if (!phone) sum.current?.focus();
          }}
          options={kinds}
        />
      )}
      <div className="uk-rmk__step" data-pad="true">
      <div className="uk-rmk__step-main">
      {kind === "fix" && <PosRow label={tr("pos.expected_in_till")} value={formatMoney(drawer)} strong />}
      <PosField
        label={kind === "fix" ? tr("pos.count_till") : tr("kit.sum")}
        inputRef={sum}
        money
        value={amount}
        error={errs.amount}
        onChange={(e) => {
          setAmount(e.target.value);
          clear("amount");
        }}
      />
      {diff !== null && <PosRow label={tr("common.difference")} value={diffText(diff, tr("pos.surplus"), tr("pos.shortage"))} strong />}
      <PosLabel htmlFor="pos-cash-reason">{tr("kit.reason")}</PosLabel>
      <PickList
        id="pos-cash-reason"
        label={tr("kit.reason")}
        value={reason}
        placeholder={tr("kit.choose_reason")}
        options={reasonOptions(list)}
        invalid={Boolean(errs.reason)}
        onChange={(x) => {
          setReason(x);
          clear("reason");
        }}
      />
      <PosError>{errs.reason}</PosError>
      {salary && payees && (
        <>
          <PosLabel htmlFor="pos-cash-payee">{tr("pos.payee")}</PosLabel>
          <PickList
            id="pos-cash-payee"
            label={tr("pos.payee")}
            value={payee}
            placeholder={tr("pos.choose_payee")}
            options={payees.people.map((p) => [p.user_id, p.name])}
            invalid={Boolean(errs.payee)}
            onChange={(x) => {
              setPayee(x);
              clear("payee");
            }}
          />
          <PosError>{errs.payee}</PosError>
        </>
      )}
      <PosField
        label={tr("pos.note")}
        size={44}
        maxLength={300}
        placeholder={other ? tr("pos.own_words") : tr("common.optional")}
        value={comment}
        error={errs.comment}
        onChange={(e) => {
          setComment(e.target.value);
          clear("comment");
        }}
      />
      </div>
      <PosPad
        value={amount}
        onChange={(x) => {
          setAmount(x);
          clear("amount");
        }}
      />
      </div>
      <PosButton kind="go" onClick={next}>
        {tr("common.post")}
      </PosButton>
    </PosModal>
  );
}

/** «+500 ₸ излишек» / «−500 ₸ недостача» / «сходится» — расхождение со знаком и словом (замечание 271). */
function diffText(v: number | null, plus: string, minus: string): string {
  if (v === null) return "";
  if (v === 0) return tr("common.matches");
  return v > 0 ? `+${formatMoney(v)} ${plus}` : `−${formatMoney(-v)} ${minus}`;
}

/**
 * Закрытие смены одним экраном (ADR-0126): посчитано в кассе — расхождение сразу (считает сервер), причина — когда не
 * сошлось; «Оставить на завтра» заполнено суммой прошлой смены; Z-отчёт внешней кассы раскрывает «Добавить».
 */
function CloseDialog({
  env,
  last,
  warn,
  staff,
  reasons,
  rules,
  onClose,
  onClosed,
}: {
  env: PosEnv;
  last?: string;
  /** Почему закрыть нужно сейчас: смена вчерашняя. */
  warn?: string;
  /** Кто в кассе: их смена закончится вместе с ней. */
  staff: PosState["staff"];
  reasons: ReasonView[];
  rules: ReturnType<typeof moneyRules>;
  onClose: () => void;
  onClosed: (r: ShiftReport) => void;
}) {
  const [rep, setRep] = useState<ShiftReport | null>(null);
  const [counted, setCounted] = useState("");
  // Не меняли — сумма прошлой смены, но не больше посчитанного.
  const [typedNext, setTypedNext] = useState<string | null>(null);
  const [withZ, setWithZ] = useState(false);
  const [zSum, setZSum] = useState("");
  const [zNo, setZNo] = useState("");
  const [reason, setReason] = useState("");
  const [reasonText, setReasonText] = useState("");
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [drop, setDrop] = useState(false);
  const [busy, setBusy] = useState(false);
  const [want, setWant] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // Вместе со сменой удаляются отложенные чеки — подтверждение то же, что у удаления товара (замечание 618).
  const pinShift = useNeedsPin("shift");
  const pinHeld = useNeedsPin("remove_line") && drop;
  const pin = pinShift || pinHeld;
  const [sign, setSign] = useState(false);
  const countedT = counted.trim() ? parseMoneyField(counted, rules) : null;
  const zT = zSum.trim() ? parseMoneyField(zSum, rules) : null;
  // Пока считают, на другом устройстве продают (ADR-0141): итоги обновляются сами.
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let live = true;
    const ask = (quiet: boolean) =>
      void api
        .shiftReport(env.session, { counted: countedT, z_sum: zT })
        .then((r) => live && setRep(r))
        .catch((e: unknown) => live && !quiet && setErrs({ form: errText(env, e, tr("pos.shift_totals_failed")) ?? "" }));
    const t = window.setTimeout(() => ask(false), 150);
    const every = window.setInterval(() => ask(true), 5_000);
    return () => {
      live = false;
      window.clearTimeout(t);
      window.clearInterval(every);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countedT, zT, again]);
  const diffReasons = reasons.filter((r) => r.operation === "cash_diff");
  const other = diffReasons.find((r) => r.id === reason)?.name === REASON_OTHER;
  const diff = countedT !== null ? (rep?.cash_diff ?? null) : null;
  // С прошлой смены ничего не осталось — в кассе остаётся всё посчитанное (замечание 354).
  const start = rep?.shift.cash_start || null;
  const nextAuto = start !== null && countedT !== null ? Math.min(start, countedT) : (start ?? countedT);
  const next = typedNext ?? (nextAuto === null ? "" : numberField(nextAuto / 100));
  const nextT = next.trim() ? parseMoneyField(next, rules) : countedT;
  // Оставляют больше посчитанного — ошибка у поля сразу (замечание 426).
  const nextOver = nextT !== null && countedT !== null && nextT > countedT ? tr("pos.float_over", { counted: formatMoney(countedT) }) : null;
  const field = (k: string, set: (x: string) => void) => (x: string) => {
    set(x);
    setErrs((e) => Object.fromEntries(Object.entries(e).filter(([key]) => key !== k && key !== "form")));
  };
  const check = (): boolean => {
    const e: Record<string, string> = {};
    if (countedT === null) e.counted = tr("pos.count_till");
    if (next.trim() && nextT === null) e.next = tr("pos.float_number");
    if (nextOver) e.next = nextOver;
    if (zSum.trim() && zT === null) {
      e.z = tr("pos.z_sum_number");
      setWithZ(true);
    }
    if (diff !== null && diff !== 0 && !reason) e.reason = tr("pos.difference_choose_reason");
    if (diff !== 0 && other && !reasonText.trim()) e.reasonText = tr("common.write_reason");
    // Сначала поля, потом вопрос об отложенных чеках (замечание 270).
    if (Object.keys(e).length === 0 && rep && rep.held > 0 && !drop) e.form = tr("pos.held_left");
    setErrs(e);
    return Object.keys(e).length === 0;
  };
  const send = async (by: Confirmation | null) => {
    const off = diff !== null && diff !== 0;
    onClosed(
      await api
        .closeShift(env.session, {
          cash_counted: countedT ?? 0,
          expected: rep?.cash_expected ?? null,
          cash_next: nextT ?? 0,
          diff_reason_id: off ? reason || null : null,
          diff_comment: off && other ? reasonText.trim() : null,
          z_sum: zT,
          z_number: zNo.trim() || null,
          drop_held: drop,
          confirmation: by,
        })
        .catch((e: unknown) => {
          // Продали на другом устройстве — в окне уже новые итоги.
          if (e instanceof RequestError && e.code === "conflict") {
            setSign(false);
            setErrs({ form: e.message });
          }
          setAgain((n) => n + 1);
          throw e;
        }),
    );
  };
  // Расхождение ещё считает сервер — смена закроется, когда оно известно: причину спросят до закрытия.
  const settled = countedT === null || rep?.cash_counted === countedT;
  const close = async () => {
    if (busy) return;
    if (!settled) return setWant(true);
    if (!check()) return;
    if (pin) return setSign(true);
    setBusy(true);
    try {
      await send(null);
    } catch (e) {
      setErrs({ form: errText(env, e, tr("pos.shift_close_failed")) ?? "" });
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!want || !settled) return;
    setWant(false);
    void close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want, settled]);
  // Enter ведёт в следующее поле и закрывает смену только в последнем (ADR-0075).
  useEnter(() => {
    const fields = [...(box.current?.querySelectorAll<HTMLInputElement>('input:not([type="checkbox"])') ?? [])];
    const at = fields.indexOf(document.activeElement as HTMLInputElement);
    const to = at < 0 ? undefined : fields[at + 1];
    if (to) to.focus();
    else void close();
  }, !sign);
  if (sign)
    return (
      <PosConfirm
        right="pos.shift.open_close"
        title={tr("pos.shift_closing")}
        text={tr("pos.counted_sum", { sum: formatMoney(countedT ?? 0) })}
        okLabel={tr("pos.close_shift")}
        tone="close"
        onConfirm={(by) => send(confirmation(by))}
        onClose={() => setSign(false)}
      />
    );
  return (
    <PosModal title={tr("pos.shift_closing")} width={640} onClose={onClose}>
      {!rep ? (
        errs.form ? <PosError>{errs.form}</PosError> : <Skeleton />
      ) : (
        <>
          {warn && <PosNotice kind="warn">{warn}</PosNotice>}
          {staff.length > 1 ? <PosNote>{tr("pos.all_leave", { names: staff.map((s) => s.name).join(", ") })}</PosNote> : last && <PosNote>{tr("pos.last_leaves", { name: last })}</PosNote>}
          <div ref={box} className="uk-rmk__close-shift">
            <div className="uk-rmk__close-part">
              <PosField label={tr("pos.counted_in_till")} strong money autoFocus value={counted} error={errs.counted} onChange={(e) => field("counted", setCounted)(e.target.value)} />
              <PosRow label={tr("pos.expected")} value={formatMoney(rep.cash_expected)} strong />
              {rep.waiting && <PosNote>{rep.waiting.seen_at ? tr("pos.takes_wait", { name: rep.waiting.computer, time: hhmm(rep.waiting.seen_at) }) : tr("pos.takes_unknown", { name: rep.waiting.computer })}</PosNote>}
              <PosRow label={tr("common.difference")} value={diff === null ? "—" : diffText(diff, tr("pos.surplus"), tr("pos.shortage"))} strong />
              <PosSlot show={diff !== null && diff !== 0}>
                <PosLabel htmlFor="pos-diff-reason">{tr("common.difference_reason")}</PosLabel>
                <PickList id="pos-diff-reason" label={tr("common.difference_reason")} value={reason} placeholder={tr("kit.choose_reason")} options={reasonOptions(diffReasons)} invalid={Boolean(errs.reason)} onChange={field("reason", setReason)} />
                {other && diff !== 0 && <PosField label={tr("kit.own_words_reason")} size={44} maxLength={300} value={reasonText} error={errs.reasonText} onChange={(e) => field("reasonText", setReasonText)(e.target.value)} />}
                <PosError>{errs.reason}</PosError>
              </PosSlot>
            </div>
            <div className="uk-rmk__close-part">
              <PosField label={tr("pos.leave_tomorrow")} strong money value={next} error={nextOver ?? errs.next} onFocus={(e) => e.target.select()} onChange={(e) => field("next", setTypedNext)(e.target.value)} />
              <PosRow label={tr("pos.take_out_of_till")} value={countedT === null || nextT === null || nextOver ? "—" : formatMoney(countedT - nextT)} strong />
            </div>
            <div className="uk-rmk__close-part uk-rmk__close-z">
              <PosFold label={tr("pos.ext_z")} value={zT === null ? tr("kit.add_parts") : formatMoney(zT)} open={withZ} onToggle={() => setWithZ(!withZ)} />
              {withZ && (
                <div className="uk-rmk__close-two">
                  <PosField label={tr("kit.sum")} money autoFocus size={48} value={zSum} error={errs.z} onChange={(e) => field("z", setZSum)(e.target.value)} />
                  <PosField label={tr("pos.z_number")} size={48} maxLength={40} value={zNo} onChange={(e) => setZNo(e.target.value)} />
                </div>
              )}
              {zT !== null && rep.z_diff !== null && rep.z_diff !== 0 && <PosRow label={tr("pos.z_vs_program")} value={diffText(rep.z_diff, tr("pos.more_in_z"), tr("pos.less_in_z"))} />}
            </div>
          </div>
          {rep.held > 0 && (
            <label className="uk-rmk__item-box">
              <span className="uk-rmk__item">
                <b>{tr("pos.held_delete")}</b>
                <small>{tr("pos.held_will_delete", { held: rep.held })}</small>
              </span>
              <Checkbox
                label={tr("pos.held_delete")}
                checked={drop}
                onChange={() => {
                  setDrop(!drop);
                  setErrs({});
                }}
              />
            </label>
          )}
          <PosError>{errs.form}</PosError>
          <div className="uk-rmk__actions">
            <PosButton kind="go" disabled={busy} onClick={() => void close()}>
              {tr("pos.close_shift")}
            </PosButton>
          </div>
        </>
      )}
    </PosModal>
  );
}

/**
 * «Отчёт о смене» (ТЗ ревизии 255): № смены, время, продажи, возвраты, выручка, наличными, картой, в кассе по программе;
 * «Печать» — на чековый принтер. Не фискальный X-отчёт.
 */
function ReportDialog({ env, onClose }: { env: PosEnv; onClose: () => void }) {
  const [look] = useReceiptLook(env.session);
  const [rep, setRep] = useState<ShiftReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    api
      .shiftReport(env.session)
      .then(setRep)
      .catch((e: unknown) => setErr(errText(env, e, tr("pos.shift_report_failed"))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const s = rep?.shift;
  const rows: [string, string][] = rep && s
    ? [
        [tr("common.shift"), tr("pos.shift_since", { s: noText(s.number), openedAt: hhmm(s.opened_at) })],
        [tr("common.sales"), `${formatMoney(s.sales_total)} · ${s.sales_count} ${plural(s.sales_count, CHECK_FORMS)}`],
        [tr("common.returns"), s.returns_total > 0 ? `−${formatMoney(s.returns_total)}` : formatMoney(0)],
        [tr("common.revenue"), formatMoney(rep.revenue)],
        [tr("common.in_cash"), formatMoney(rep.sales_cash - rep.returns_cash)],
        [tr("common.by_card"), formatMoney(rep.sales_card - rep.returns_card)],
        [tr("pos.till_by_program"), formatMoney(rep.cash_expected)],
      ]
    : [];
  return (
    <PosModal view title={tr("pos.shift_report")} width={520} onClose={onClose}>
      {!rep && !err && <Skeleton />}
      {err && <PosError>{err}</PosError>}
      {rows.map(([label, value]) => (
        <PosRow key={label} label={label} value={value} strong={label === tr("common.revenue")} />
      ))}
      {rep && <PosNote small>{tr("pos.not_x_report")}</PosNote>}
      <div className="uk-rmk__actions">
        <PosButton kind="plain" onClick={onClose}>
          {tr("kit.close")}
        </PosButton>
        <PosButton
          kind="go"
          disabled={!rep || printing}
          onClick={() => {
            setPrinting(true);
            setErr(null);
            void printReceipt(() => setPrinting(false)).then((e) => {
              setPrinting(false);
              if (e) setErr(e);
            });
          }}
        >
          {tr("kit.print")}
        </PosButton>
      </div>
      {rep && s && (
        <PrintArea className="uk-print-area--receipt">
          <CheckReceipt tape={prefs.receiptTape()} logo={look?.logo} size={look?.size} store={env.me.store_name} title={tr("pos.shift_report_no", { s: noText(s.number) })} meta={[formatDateTime(new Date().toISOString()), tr("pos.not_fiscal")]} lines={[]} totals={rows.slice(1)} />
        </PrintArea>
      )}
    </PosModal>
  );
}

/**
 * «Возврат»: найти чек продажи — по номеру, по дате или сканом штрихкода с чека (ТЗ §9.1; ADR-0040 п. 2; по телефону
 * — В3). В макете окна нет — кассовый вид (ADR-0041).
 */
function FindCheckDialog({ env, onOpen, onClose }: { env: PosEnv; onOpen: (c: CheckView) => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const [date, setDate] = useState("");
  const [phone, setPhone] = useState("");
  const [list, setList] = useState<CheckSummary[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Телефон покупателя — от четырёх последних цифр (ТЗ §9.1).
  const byPhone = env.me.permissions.includes("pos.customer.find");
  const tail = phone.replace(/\D/g, "").length >= 4 ? phone : null;
  const open = async (id: string) => {
    try {
      onOpen(await api.posCheck(env.session, id));
    } catch (e) {
      setErr(errText(env, e, tr("pos.check_open_failed")));
    }
  };
  const byCode = async (code: string) => {
    try {
      onOpen(await api.checkByCode(env.session, code));
    } catch {
      setErr(tr("pos.check_by_code_not_found", { code }));
    }
  };
  // Подходящие чеки — при наборе номера; дата — необязательный уточнитель (ТЗ §9.1, замечание 327).
  useEffect(() => {
    const n = text.trim().replace(/\D/g, "");
    const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(date.trim());
    const no = typedNo(text);
    // Ничего не набрано — последние чеки: нужный выбирают без набора (замечание 842).
    if (CHECK_CODE.test(n) || (text.trim() && no === null)) {
      setList(null);
      return;
    }
    let live = true;
    const t = window.setTimeout(() => {
      api
        .searchChecks(env.session, { number: no, date: m ? `${m[3]}-${m[2]}-${m[1]}` : null, phone: tail })
        .then((r) => live && setList(r))
        .catch((e: unknown) => live && setErr(errText(env, e, tr("pos.check_find_failed"))));
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, date, tail]);
  const enter = () => {
    const n = text.trim().replace(/\D/g, "");
    if (CHECK_CODE.test(n)) return void byCode(n);
    if (date.trim() && dateError(date)) return;
    if (list && list.length > 0) return void open(list[0].id);
    if (!n && !date.trim() && !tail) setErr(tr("pos.enter_or_scan_check"));
  };
  useEnter(enter);
  useScanner((code) => void byCode(code));
  return (
    <PosModal title={tr("pos.return_find_check")} width={520} typed={!!list?.length} onClose={onClose}>
      <PosField
        label={tr("pos.check_no_or_scan_short")}
        size={48}
        // Не цифровая: на ней у телефона нет дефиса, а номер — «5‑1».
        inputMode="text"
        autoComplete="off"
        value={text}
        error={err}
        onChange={(e) => {
          setText(e.target.value);
          setErr(null);
        }}
      />
      <PosDateField
        label={tr("pos.purchase_date")}
        value={date}
        max={todayIso()}
        error={date.length >= 10 || /[^\d.]/.test(date) ? dateError(date) : null}
        onChange={(v) => {
          setDate(v);
          setErr(null);
        }}
      />
      {byPhone && (
        <PosField
          label={tr("pos.customer_phone")}
          size={48}
          inputMode="tel"
          autoComplete="off"
          placeholder={tr("pos.phone_tail_hint")}
          value={phone}
          onChange={(e) => {
            setPhone(e.target.value.replace(/[^\d+ ]/g, ""));
            setErr(null);
          }}
        />
      )}
      {list !== null &&
        (list.length === 0 ? (
          <PosNote>{tr("pos.no_checks_found")}</PosNote>
        ) : (
          <div className="uk-rmk__founds" role="listbox" aria-label={tr("pos.matching_checks")}>
            {list.slice(0, 20).map((c) => (
              <PosItem
                key={c.id}
                title={tr("pos.check_at", { c: noText(c.number), at: formatDateTime(c.at) })}
                sub={`${c.items} ${plural(c.items, PAIR_FORMS)} · ${formatMoney(c.total)}`}
                onOpen={() => void open(c.id)}
              />
            ))}
          </div>
        ))}
    </PosModal>
  );
}
