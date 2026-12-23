import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  Banner,
  CheckReceipt,
  DataTable,
  PickList,
  PosAsk,
  PosBack,
  PosBills,
  PosButton,
  PosCard,
  PosChoice,
  PosConfirm,
  PosError,
  PosDateField,
  PosField,
  PosFill,
  PosItem,
  PosKey,
  PosLabel,
  PosLines,
  PosLink,
  PosMeta,
  PosModal,
  PosNote,
  PosNotice,
  PosPay,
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
  PosSize,
  PosStaff,
  PosStat,
  PosToast,
  PosTotal,
  Skeleton,
  StatusPill,
  formatDateTime,
  formatMoney,
  moneyRules,
  openWhatsApp,
  parseMoneyField,
  notFoundText,
  dateError,
  todayIso,
  PHONE_PLACEHOLDER,
  numberText,
  plural,
  useNumbers,
  useScanner,
  type ConfirmBy,
  type Column,
  type PosLine,
} from "@retail/ui-kit";
import { hhmm } from "./time";
import { useReceiptLook } from "./receiptLook";
import {
  api,
  RequestError,
  type CartLineInput,
  type CheckLineView,
  type CheckSummary,
  type CheckView,
  type Confirmation,
  type LockScreenUser,
  type Me,
  type PosState,
  type QuoteView,
  type ReasonView,
  type ShiftReport,
  type StaffPerson,
  type StockProduct,
} from "../../api/client";
import { useLink } from "../../api/link";
import { t } from "../../i18n";
import { printReceipt } from "./receiptPrint";
import { prefs } from "../../app/prefs";
import { PrintArea } from "../../app/PrintArea";

/**
 * Касса — строго по макету RMK, кассовый размер (ТЗ §9.1; ADR-0038, ADR-0041): открытие смены → продажа (скан или поиск
 * → чек → оплата → «Чек проведён») → возврат по чеку → отложенные → история → внесение и изъятие → закрытие смены.
 * Клавиши: F2 оплатить, F3 возврат, F4 отложенные, F7 история, F8 внесение и изъятие, F9 / F10 / F11 — наличные, карта,
 * смешанная; Enter — оплатить или подтвердить; Esc — закрыть окно. Суммы, скидки, сдачу и остаток картой считает сервер.
 */
export interface PosEnv {
  session: string;
  me: Me;
  onLock: (reason: string | null) => void;
}

const CHECK_FORMS: [string, string, string] = ["чек", "чека", "чеков"];
const PAIR_FORMS: [string, string, string] = ["позиция", "позиции", "позиций"];
/** Бейдж сотрудника: «B» + 11 символов (ТЗ 7.7). */
const BADGE = /^B[0-9A-Z]{11}$/;
/** Штрихкод чека: «99» + номер из 10 цифр (ADR-0040 п. 2). */
const CHECK_CODE = /^99\d{10}$/;
const PAY_TEXT: Record<string, string> = { cash: "Наличные", card: "Карта", mixed: "Смешанная" };
const OTHER = "другое";

type Pay = "cash" | "card" | "mixed";

type Modal =
  | { kind: "pay" }
  | { kind: "done"; check: CheckView }
  | { kind: "held" }
  | { kind: "history" }
  | { kind: "check"; id: string; back: boolean }
  | { kind: "cash" }
  | { kind: "close" }
  | { kind: "crew" }
  | { kind: "discount"; sku: string }
  | { kind: "nostock" }
  | { kind: "return"; check: CheckView }
  | { kind: "find" }
  | { kind: "report" };

function errText(env: PosEnv, e: unknown, fallback: string): string | null {
  if (e instanceof RequestError && e.status === 401) {
    env.onLock(null);
    return null;
  }
  if (e instanceof RequestError && e.offline) return "Нет связи с сервером — повторите, когда связь вернётся";
  return e instanceof RequestError ? e.message : fallback;
}

function confirmation(by: ConfirmBy): Confirmation {
  return by.by === "pin" ? { by: "pin", pin: by.pin, user_id: by.user_id } : { by: "badge", code: by.code };
}

/** Номер чека: продажа — «418», возврат — своя серия «2‑В» (замечание 276). */
function checkNo(kind: string, n: number | null): string {
  return n === null ? "" : kind === "return" ? `${n}‑В` : String(n);
}

/** Штрихкод номера чека продажи: «99» + номер из 10 цифр (ADR-0040 п. 2). */
function checkCode(kind: string, n: number | null): string | undefined {
  return kind === "sale" && n !== null ? `99${String(n).padStart(10, "0")}` : undefined;
}


function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function sizeOf(l: { name: string; size_label: string | null }): string {
  return `${l.name} · ${l.size_label ?? "—"}`;
}

/** Причины из справочника с «Другое» в конце (замечание 286). */
function reasonOptions(list: ReasonView[]): [string, string][] {
  const rest = list.filter((r) => r.name !== OTHER).map((r): [string, string] => [r.id, cap(r.name)]);
  const other = list.find((r) => r.name === OTHER);
  return other ? [...rest, [other.id, "Другое"]] : rest;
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

export function PosSection(env: PosEnv) {
  const [pos, setPos] = useState<PosState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reasons, setReasons] = useState<ReasonView[]>([]);
  const load = useCallback(async () => {
    setError(null);
    try {
      setPos(await api.posState(env.session));
    } catch (e) {
      setError(errText(env, e, "Не удалось загрузить кассу"));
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
  if (error) return <Banner kind="error">{error}</Banner>;
  if (!pos) return <PosLoading />;
  if (!pos.shift) return <OpenShift env={env} pos={pos} onOpened={setPos} />;
  return <Sale env={env} pos={pos} setPos={setPos} reasons={reasons} />;
}

/**
 * Поле «Отсканируйте бейдж или введите PIN-код» (макет RMK, 52 px): скан бейджа — сразу; PIN — после выбора, чей он
 * (сотрудники этой кассы, как на экране входа).
 */
function BadgeField({ onBy, skip }: { onBy: (by: Confirmation) => Promise<void>; skip: string[] }) {
  const [v, setV] = useState("");
  const [who, setWho] = useState<LockScreenUser[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const run = async (by: Confirmation) => {
    setErr(null);
    try {
      await onBy(by);
      setV("");
      setWho(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Не удалось");
    }
  };
  const submit = async () => {
    const t = v.trim().toUpperCase();
    if (BADGE.test(t)) return run({ by: "badge", code: t });
    if (/^\d{4}$/.test(t)) {
      try {
        setWho((await api.lockScreenUsers(prefs.deviceToken() ?? "")).filter((u) => !skip.includes(u.user_id)));
      } catch {
        setErr("Не удалось загрузить сотрудников — отсканируйте бейдж");
      }
      return;
    }
    setErr("Отсканируйте бейдж или введите PIN-код из 4 цифр");
  };
  return (
    <>
      <PosField
        label="Бейдж или PIN"
        hideLabel
        size="badge"
        type="password"
        autoComplete="off"
        placeholder="Отсканируйте бейдж или введите PIN-код"
        value={v}
        error={err}
        onChange={(e) => {
          setV(e.target.value);
          setErr(null);
          setWho(null);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          void submit();
        }}
      />
      {who && (
        <>
          <PosLabel>Чей PIN-код?</PosLabel>
          {who.length === 0 ? (
            <PosNote small>Все сотрудники уже на смене</PosNote>
          ) : (
            <div className="uk-rmk__bills">
              {who.map((u) => (
                <PosButton key={u.user_id} kind="plain" onClick={() => void run({ by: "pin", pin: v.trim(), user_id: u.user_id })}>
                  {u.display_name}
                </PosButton>
              ))}
            </div>
          )}
        </>
      )}
    </>
  );
}

/**
 * Открытие смены (макет RMK): окно 560 px поверх кассы — «‹ На главную», дата, кто на смене (вошедший — сразу, другие —
 * бейджем или PIN), наличные на начало с подстановкой размена; пустой размен — вопрос (замечание 282).
 */
function OpenShift({ env, pos, onOpened }: { env: PosEnv; pos: PosState; onOpened: (p: PosState) => void }) {
  const rules = moneyRules(useNumbers());
  const [cash, setCash] = useState(pos.cash_suggested !== null ? numberText(String(pos.cash_suggested / 100).replace(".", ",")) : "");
  const [crew, setCrew] = useState<{ by: Confirmation; person: StaffPerson }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const today = cap(new Date().toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" }));
  const open = async (zero: boolean) => {
    const empty = cash.trim() === "";
    if (empty && !zero) return setAsk(true);
    const v = empty ? 0 : parseMoneyField(cash, rules);
    if (v === null) return setError("Введите сумму наличных в кассе");
    setAsk(false);
    setBusy(true);
    setError(null);
    try {
      onOpened(await api.openShift(env.session, v, crew.map((c) => c.by)));
    } catch (e) {
      setError(errText(env, e, "Не удалось открыть смену"));
    } finally {
      setBusy(false);
    }
  };
  useEnter(() => void open(false), !ask);
  return (
    <div className="uk-rmk" data-mode="sale">
      <PosModal
        title="Открытие смены"
        center
        aside={
          <PosButton kind="link" onClick={() => (window.location.hash = "#/home")}>
            ‹ На главную
          </PosButton>
        }
      >
        <PosNote>{today}</PosNote>
        <PosLabel>Состав смены</PosLabel>
        <PosNote>Каждый сотрудник регистрирует начало работы: сканирует бейдж или вводит PIN-код. Первый открывает смену. Табель заполняется автоматически.</PosNote>
        <BadgeField
          skip={[env.me.user_id, ...crew.map((c) => c.person.user_id)]}
          onBy={async (by) => {
            const person = await api.identifyStaff(env.session, by);
            if (person.user_id === env.me.user_id || crew.some((c) => c.person.user_id === person.user_id)) throw new Error(`${person.name} уже в списке`);
            setCrew((c) => [...c, { by, person }]);
          }}
        />
        <PosStaff name={env.me.display_name} note="откроет смену" />
        {crew.map((c) => (
          <PosStaff key={c.person.user_id} name={c.person.name} note={c.by.by === "badge" ? "бейдж" : "PIN-код"} />
        ))}
        <PosField
          label="Наличные в кассе на начало (размен)"
          strong
          money
          value={cash}
          error={error}
          onChange={(e) => {
            setCash(e.target.value);
            setError(null);
            setAsk(false);
          }}
        />
        {pos.cash_suggested !== null && <PosNote small>Прошлую смену закрыли с разменом {formatMoney(pos.cash_suggested)} — подставлено автоматически</PosNote>}
        {ask && <PosAsk text="Размен не указан. Открыть смену с 0 ₸ в кассе?" okLabel="Открыть с 0 ₸" onYes={() => void open(true)} onNo={() => setAsk(false)} />}
        <PosButton kind="open" disabled={busy} onClick={() => void open(false)}>
          Открыть смену
        </PosButton>
      </PosModal>
    </div>
  );
}

interface CartLine extends CartLineInput {
  /** Чем подтверждена ручная скидка строки. */
  by?: Confirmation;
}

function Sale({ env, pos, setPos, reasons }: { env: PosEnv; pos: PosState; setPos: (p: PosState) => void; reasons: ReasonView[] }) {
  const shift = pos.shift;
  const rules = moneyRules(useNumbers());
  const link = useLink();
  const [lines, setLines] = useState<CartLine[]>([]);
  const [quote, setQuote] = useState<QuoteView | null>(null);
  const [checkId, setCheckId] = useState<string>(() => crypto.randomUUID());
  const [seller, setSeller] = useState<string>("");
  const [sellerErr, setSellerErr] = useState<string | null>(null);
  const [pay, setPay] = useState<Pay>("cash");
  const [part, setPart] = useState("");
  const [modal, setModal] = useState<Modal | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [noStock, setNoStock] = useState<Confirmation | null>(null);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<StockProduct[]>([]);
  const [searching, setSearching] = useState<"" | "busy" | "none">("");
  const scanRef = useRef<HTMLInputElement>(null);
  const can = (p: string) => env.me.permissions.includes(p);
  const partT = part.trim() ? parseMoneyField(part, rules) : null;
  // Продолженный отложенный чек — в работе, а не в «Отложенных» (замечание 321); на сервере он остаётся отложенным,
  // пока его не оплатили, — программа может закрыться посреди продажи.
  const held = pos.held.filter((h) => !(lines.length > 0 && h.id === checkId));
  // Из продолженного отложенного убрали все строки — он больше не нужен: удаляется на сервере и не возвращается
  // в «Отложенные» (замечание 362, регресс 321).
  useEffect(() => {
    if (lines.length > 0 || !pos.held.some((h) => h.id === checkId)) return;
    const id = checkId;
    setCheckId(crypto.randomUUID());
    void api
      .deleteHeld(env.session, id)
      .then(() => api.posState(env.session))
      .then(setPos)
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines.length, checkId]);
  const [dropHeld, setDropHeld] = useState<CheckSummary | null>(null);
  // Чек опустел — «Добавлено: …» больше не к чему (замечание 363); ошибки остаются.
  useEffect(() => {
    if (lines.length === 0) setNotice((n) => (n?.kind === "ok" ? null : n));
  }, [lines.length]);

  // Один на смене — он и продавец; ушёл со смены — продавец снимается.
  useEffect(() => {
    if (pos.staff.length === 1) setSeller(pos.staff[0].user_id);
    else if (seller && !pos.staff.some((s) => s.user_id === seller)) setSeller("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pos.staff]);

  // Чек — расчёт сервера при каждом изменении; смешанная — остаток картой тоже сервер.
  useEffect(() => {
    if (lines.length === 0) {
      setQuote(null);
      return;
    }
    let live = true;
    const t = window.setTimeout(() => {
      api
        .quote(
          env.session,
          lines.map(({ sku_id, qty, discount }) => ({ sku_id, qty, discount })),
          { cash_part: pay === "mixed" ? partT : null },
        )
        .then((r) => {
          if (live) setQuote(r);
        })
        .catch((e: unknown) => live && setNotice({ kind: "error", text: errText(env, e, "Не удалось посчитать чек") ?? "" }));
    }, 100);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, pay, partT, env.session]);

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

  const add = (sku: string, label: string) => {
    setLines((ls) => {
      const i = ls.findIndex((l) => l.sku_id === sku);
      if (i < 0) return [...ls, { sku_id: sku, qty: 1, discount: 0 }];
      return ls.map((l, k) => (k === i ? { ...l, qty: l.qty + 1 } : l));
    });
    setNoStock(null);
    setQ("");
    setFound([]);
    setNotice({ kind: "ok", text: `Добавлено: ${label}` });
  };

  // Бейдж в поле скана — продавец (ADR-0041); не на смене — сначала на смену.
  const badgeSeller = async (code: string) => {
    const by: Confirmation = { by: "badge", code };
    try {
      const p = await api.identifyStaff(env.session, by);
      if (!pos.staff.some((s) => s.user_id === p.user_id)) setPos(await api.addStaff(env.session, by));
      setSeller(p.user_id);
      setSellerErr(null);
      setNotice({ kind: "ok", text: `Продавец: ${p.name}` });
    } catch (e) {
      const t = errText(env, e, "Бейдж не найден");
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
        if (errText(env, e, "") !== null) setNotice({ kind: "error", text: `Чек по штрихкоду ${code} не найден` });
      }
      return;
    }
    try {
      const b = await api.barcode(env.session, code);
      add(b.sku_id, `${b.name} · ${b.size_label ?? "—"}`);
    } catch (e) {
      // Неизвестный штрихкод — заметно, с самим кодом (замечание 288).
      if (errText(env, e, "") !== null) setNotice({ kind: "error", text: `Штрихкод ${code} не найден` });
    }
  };
  useScanner((code) => void scan(code), modal === null);

  const reset = () => {
    // Новый чек — без строки «Добавлено: …» от прежнего (замечание 363).
    setNotice(null);
    setLines([]);
    setQuote(null);
    setNoStock(null);
    setPart("");
    setCheckId(crypto.randomUUID());
  };
  const refresh = async () => setPos(await api.posState(env.session));

  const payNow = () => {
    if (!quote || lines.length === 0) return;
    // Двое и больше на смене — без продавца не оплатить; ошибка у поля «Продавец» (замечание 317).
    if (pos.staff.length >= 2 && !seller) {
      setSellerErr("Выберите продавца — на смене несколько сотрудников");
      document.getElementById("pos-seller")?.focus();
      return;
    }
    if (pay === "mixed" && (partT === null || partT <= 0 || partT >= quote.total))
      return setNotice({ kind: "error", text: "Смешанная оплата: введите, сколько наличными — меньше суммы чека" });
    if (quote.shortages.length > 0 && !noStock) return setModal({ kind: "nostock" });
    setModal({ kind: "pay" });
  };
  const hold = async () => {
    if (lines.length === 0) return;
    try {
      await api.createCheck(env.session, {
        id: checkId,
        seller_id: seller || null,
        lines: lines.map(({ sku_id, qty, discount }) => ({ sku_id, qty, discount })),
        payments: [],
        hold: true,
        discount_confirmation: null,
        no_stock_confirmation: null,
        fiscal_number: null,
      });
      reset();
      await refresh();
      setModal(null);
      setToast("Чек отложен. Продолжить — «Отложенные» (F4)");
    } catch (e) {
      setNotice({ kind: "error", text: errText(env, e, "Не удалось отложить чек") ?? "" });
    }
  };
  const resume = async (s: CheckSummary) => {
    try {
      const c = await api.posCheck(env.session, s.id);
      if (lines.length) await hold();
      setLines(c.lines.map((l) => ({ sku_id: l.sku_id, qty: l.qty, discount: 0 })));
      setCheckId(c.id);
      setModal(null);
      setToast("Отложенный чек открыт");
    } catch (e) {
      setNotice({ kind: "error", text: errText(env, e, "Не удалось открыть отложенный чек") ?? "" });
    }
  };

  // Клавиши кассы (ADR-0041); при открытом окне — только Esc и Enter окна.
  const keys = useRef<(e: globalThis.KeyboardEvent) => void>(() => undefined);
  keys.current = (e) => {
    if (modal !== null || document.querySelector('[role="dialog"]')) return;
    const act: Record<string, (() => void) | undefined> = {
      F2: payNow,
      F3: can("pos.return") ? () => setModal({ kind: "find" }) : undefined,
      F4: () => setModal({ kind: "held" }),
      F7: () => setModal({ kind: "history" }),
      F8: can("pos.cash_in_out") ? () => setModal({ kind: "cash" }) : undefined,
      F9: () => setPay("cash"),
      F10: () => setPay("card"),
      F11: () => setPay("mixed"),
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
    if (e.key !== "Enter") return;
    e.preventDefault();
    const t = q.trim();
    // Пустое поле — Enter оплачивает (ADR-0041).
    if (!t) return payNow();
    if (/^\d{6,}$/.test(t) || BADGE.test(t.toUpperCase())) return void scan(t);
    const only = found.length === 1 ? found[0].skus.filter((s) => s.qty > 0) : [];
    if (only.length === 1) add(only[0].sku_id, `${found[0].name} · ${only[0].size_label ?? "—"}`);
  };

  const view = (sku: string) => quote?.lines.find((x) => x.sku_id === sku);
  const cart: PosLine[] = lines.map((l, i) => {
    const v = view(l.sku_id);
    const stock = !v ? "" : v.stock < l.qty ? `нет на складе: есть ${Math.max(v.stock, 0)}` : v.stock === l.qty ? "последняя штука" : `в магазине ${v.stock}`;
    return {
      key: l.sku_id,
      n: i + 1,
      name: v ? sizeOf(v) : "…",
      code: v?.barcode ?? "",
      stock,
      qty: l.qty,
      price: formatMoney(v?.price ?? 0),
      disc: l.discount > 0 ? `−${formatMoney(l.discount)}` : "",
      sum: formatMoney(v?.amount ?? 0),
    };
  });
  const total = quote?.total ?? 0;
  return (
    <>
      <PosScreen
        mode="sale"
        bar={
          <>
            {/* Шапка по ТЗ ревизии 255 (замечание 326): слева «←» и «Касса», справа точка связи и четыре значка с
                подсказками; на узком окне — точка и ☰ с теми же пунктами. Колокольчика в кассе нет. */}
            <PosBack label="На главную" onClick={() => (window.location.hash = "#/home")} />
            <h1>{t("pos.title.sale")}</h1>
            <PosFill />
            <PosLink online={!link.offline} />
            <span className="uk-rmk__icons uk-rmk__wide-only">
              <PosBarIcon icon="user" label="Состав смены" onClick={() => setModal({ kind: "crew" })} />
              <PosBarIcon icon="info" label="Отчёт о смене" onClick={() => setModal({ kind: "report" })} />
              <PosBarIcon icon="lock" label="Заблокировать кассу" onClick={() => env.onLock("Касса заблокирована. Смена открыта — войдите, чтобы продолжить")} />
              {can("pos.shift.open_close") && <PosBarIcon icon="exit" label="Закрыть смену" onClick={() => setModal({ kind: "close" })} />}
            </span>
            <PosMenu
              items={[
                { text: "Состав смены", onClick: () => setModal({ kind: "crew" }) },
                { text: "Отчёт о смене", onClick: () => setModal({ kind: "report" }) },
                { text: "Заблокировать кассу", onClick: () => env.onLock("Касса заблокирована. Смена открыта — войдите, чтобы продолжить") },
                ...(can("pos.shift.open_close") ? [{ text: "Закрыть смену", danger: true, separated: true, onClick: () => setModal({ kind: "close" }) }] : []),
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
              results={
                found.length > 0 ? (
                  <PosResults>
                    {found.map((p) => (
                      <PosResult
                        key={p.product_id}
                        name={p.name}
                        meta={`${formatMoney(p.sale_price)} · арт. ${p.article}`}
                        sizes={p.skus.map((s) => (
                          <PosSize
                            key={s.sku_id}
                            label={s.qty > 0 ? `${s.size_label ?? "—"} · ${s.qty}` : (s.size_label ?? "—")}
                            none={s.qty <= 0}
                            ariaLabel={`${p.name}, размер ${s.size_label ?? "—"}${s.qty > 0 ? `, в магазине ${s.qty}` : ", нет в магазине"}`}
                            onClick={() => add(s.sku_id, `${p.name} · ${s.size_label ?? "—"}`)}
                          />
                        ))}
                      />
                    ))}
                  </PosResults>
                ) : searching ? (
                  <PosSearchState busy={searching === "busy"} text={searching === "busy" ? "Ищем…" : notFoundText(q)} />
                ) : undefined
              }
            />
            {notice && <PosNotice kind={notice.kind}>{notice.text}</PosNotice>}
            <PosLines
              lines={cart}
              onDec={(sku) => setLines((ls) => ls.map((x) => (x.sku_id === sku ? { ...x, qty: Math.max(1, x.qty - 1) } : x)))}
              onInc={(sku) => setLines((ls) => ls.map((x) => (x.sku_id === sku ? { ...x, qty: x.qty + 1 } : x)))}
              onRemove={(sku) => setLines((ls) => ls.filter((x) => x.sku_id !== sku))}
              onDisc={can("pos.discount.manual") ? (sku) => setModal({ kind: "discount", sku }) : undefined}
            />
          </>
        }
        side={
          <>
            <PosCard>
              <PosLabel htmlFor="pos-seller">Продавец</PosLabel>
              <PickList
                id="pos-seller"
                label="Продавец"
                value={seller}
                placeholder="не выбран"
                options={[["", "не выбран"], ...pos.staff.map((s): [string, string] => [s.user_id, s.name])]}
                invalid={Boolean(sellerErr)}
                onChange={(v) => {
                  setSeller(v);
                  setSellerErr(null);
                }}
              />
              {sellerErr && <PosError>{sellerErr}</PosError>}
            </PosCard>
            <PosCard>
              {/* «Позиций» — строки чека (замечание 280). */}
              <PosRow label="Позиций" value={String(lines.length)} />
              <PosRow label="Скидка" value={quote && quote.discount_total > 0 ? `−${formatMoney(quote.discount_total)}` : formatMoney(0)} />
              <PosTotal label="Итого" value={formatMoney(total)} />
            </PosCard>
            <PosPayMethods
              value={pay}
              onChange={setPay}
              options={[
                ["cash", "Наличные", "F9"],
                ["card", "Карта", "F10"],
                ["mixed", "Смешанная", "F11"],
              ] as const}
            />
            {pay === "mixed" && (
              <div className="uk-rmk__mixed">
                <PosField label="Наличными" size={44} money value={part} onChange={(e) => setPart(e.target.value)} />
                <PosField label="Картой" size={44} readOnly value={quote?.card_rest != null ? formatMoney(quote.card_rest) : "остальное"} />
              </div>
            )}
            <PosPay label={`Оплатить ${formatMoney(total)}`} disabled={!quote || lines.length === 0} onClick={payNow} />
          </>
        }
        keys={
          <>
            {can("pos.return") && <PosKey label="Возврат" keyName="F3" tone="return" onClick={() => setModal({ kind: "find" })} />}
            <PosKey label={`Отложенные · ${held.length}`} keyName="F4" onClick={() => setModal({ kind: "held" })} />
            <PosKey label="История" keyName="F7" onClick={() => setModal({ kind: "history" })} />
            {can("pos.cash_in_out") && <PosKey label="Внесение / изъятие" keyName="F8" onClick={() => setModal({ kind: "cash" })} />}
          </>
        }
      />
      {modal?.kind === "pay" && quote && (
        <PayDialog
          env={env}
          method={pay}
          quote={quote}
          lines={lines}
          part={partT}
          rules={rules}
          onClose={() => setModal(null)}
          onPaid={async (pays) => {
            const c = await api.createCheck(env.session, {
              id: checkId,
              seller_id: seller || null,
              lines: lines.map(({ sku_id, qty, discount }) => ({ sku_id, qty, discount })),
              payments: pays,
              hold: false,
              discount_confirmation: lines.find((l) => l.by)?.by ?? null,
              no_stock_confirmation: noStock,
              fiscal_number: null,
            });
            reset();
            setNotice(null);
            await refresh();
            setModal({ kind: "done", check: c });
          }}
        />
      )}
      {modal?.kind === "done" && <DoneDialog env={env} check={modal.check} onClose={() => setModal(null)} />}
      {modal?.kind === "nostock" && quote && (
        <PosConfirm
          title="Нет на складе"
          text={`${quote.shortages.map((s) => `${sizeOf(s)}: на складе ${Math.max(s.have, 0)}, в чеке ${s.need}`).join("; ")}. Продать всё равно? Подтверждает сотрудник с правом «Продажа без остатка».`}
          okLabel="Продать"
          onConfirm={async (by) => {
            setNoStock(confirmation(by));
            setModal({ kind: "pay" });
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "discount" && (
        <DiscountDialog
          env={env}
          lines={lines}
          sku={modal.sku}
          name={((v) => (v ? sizeOf(v) : ""))(view(modal.sku))}
          rules={rules}
          onClose={() => setModal(null)}
          onApply={(amount, by) => {
            setLines((ls) => ls.map((x) => (x.sku_id === modal.sku ? { ...x, discount: amount, by } : x)));
            setModal(null);
          }}
        />
      )}
      {modal?.kind === "held" && (
        <PosModal title="Отложенные чеки" width={640} onClose={() => setModal(null)}>
          <PosNote>Отложите чек, чтобы обслужить следующего покупателя, и продолжите его позже.</PosNote>
          <PosButton kind="go" disabled={lines.length === 0} onClick={() => void hold()}>
            Отложить текущий чек ({formatMoney(total)})
          </PosButton>
          {held.length === 0 ? (
            <PosNote small>Отложенных чеков нет</PosNote>
          ) : (
            held.map((h) => (
              <PosItem
                key={h.id}
                title={`Отложен в ${hhmm(h.at)} · ${formatMoney(h.total)}`}
                sub={`${h.items} ${plural(h.items, PAIR_FORMS)}${h.seller ? ` · продавец ${h.seller}` : ""}`}
                action={
                  <>
                    {/* Удалить отложенный — с подтверждением (замечание 362). */}
                    <PosButton kind="plain" onClick={() => setDropHeld(h)}>
                      Удалить
                    </PosButton>
                    <PosButton kind="soft" onClick={() => void resume(h)}>
                      Продолжить
                    </PosButton>
                  </>
                }
              />
            ))
          )}
          {dropHeld && (
            <PosAsk
              text={`Удалить отложенный чек на ${formatMoney(dropHeld.total)}? Товары вернутся в продажу.`}
              okLabel="Удалить"
              noLabel="Отмена"
              onYes={() => {
                const id = dropHeld.id;
                setDropHeld(null);
                void api
                  .deleteHeld(env.session, id)
                  .then(refresh)
                  .then(() => setToast("Отложенный чек удалён"))
                  .catch((e: unknown) => setNotice({ kind: "error", text: errText(env, e, "Не удалось удалить отложенный чек") ?? "" }));
              }}
              onNo={() => setDropHeld(null)}
            />
          )}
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
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "return" && (
        <ReturnDialog
          env={env}
          check={modal.check}
          reasons={reasons.filter((r) => r.operation === "return")}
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
          drawer={shift?.cash_now ?? 0}
          rules={rules}
          reasons={reasons}
          onClose={() => setModal(null)}
          onDone={(p, text) => {
            setPos(p);
            setModal(null);
            setToast(text);
          }}
        />
      )}
      {modal?.kind === "close" && <CloseDialog env={env} reasons={reasons} rules={rules} onClose={() => setModal(null)} onClosed={() => void refresh()} />}
      {modal?.kind === "crew" && <CrewDialog env={env} pos={pos} setPos={setPos} onClose={() => setModal(null)} />}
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
  return [[numberText(String(amount / 100).replace(".", ",")), "Без сдачи"], ...out.slice(0, 3).map((v): [string, string] => [numberText(String(v / 100)), formatMoney(v)])];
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
  part,
  rules,
  onClose,
  onPaid,
}: {
  env: PosEnv;
  method: Pay;
  quote: QuoteView;
  lines: CartLineInput[];
  part: number | null;
  rules: ReturnType<typeof moneyRules>;
  onClose: () => void;
  onPaid: (pays: { method: string; amount: number; cash_given: number | null }[]) => Promise<void>;
}) {
  const [given, setGiven] = useState("");
  const [calc, setCalc] = useState<QuoteView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const givenT = given.trim() ? parseMoneyField(given, rules) : null;
  const cashDue = method === "mixed" ? (part ?? 0) : quote.total;
  useEffect(() => {
    if (method === "card") return;
    let live = true;
    const t = window.setTimeout(() => {
      api
        .quote(env.session, lines, { cash_given: givenT, cash_part: method === "mixed" ? part : null })
        .then((q) => {
          if (!live) return;
          setCalc(q);
          // Ошибка пересчёта для недонабранной суммы не остаётся после исправления (замечание 316).
          setError(null);
        })
        .catch((e: unknown) => {
          // «Получено меньше» — только по «Провести оплату», не пока сумма набирается.
          if (live && !(e instanceof RequestError && e.status === 422)) setError(errText(env, e, "Не удалось посчитать"));
        });
    }, 100);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [givenT, method]);
  const submit = async () => {
    if (busy) return;
    if (given.trim() && givenT === null) return setError("Получено — сумма числом");
    if (givenT !== null && givenT < cashDue) return setError(`Получено меньше, чем ${formatMoney(cashDue)}`);
    setBusy(true);
    setError(null);
    try {
      if (method === "card") await onPaid([{ method: "card", amount: quote.total, cash_given: null }]);
      else if (method === "cash") await onPaid([{ method: "cash", amount: quote.total, cash_given: givenT }]);
      else {
        const rest = calc?.card_rest ?? null;
        if (part === null || rest === null) throw new RequestError(422, "validation", "Введите, сколько наличными");
        await onPaid([
          ...(part > 0 ? [{ method: "cash", amount: part, cash_given: givenT }] : []),
          ...(rest > 0 ? [{ method: "card", amount: rest, cash_given: null }] : []),
        ]);
      }
    } catch (e) {
      setError(errText(env, e, "Не удалось провести оплату"));
    } finally {
      setBusy(false);
    }
  };
  useEnter(() => void submit());
  const title = method === "card" ? "Оплата картой" : method === "cash" ? "Оплата наличными" : "Смешанная оплата";
  return (
    <PosModal title={`${title} · ${formatMoney(quote.total)}`} width={480} onClose={onClose}>
      {method === "card" && <PosNote>Проведите оплату на терминале банка на {formatMoney(quote.total)}.</PosNote>}
      {method === "mixed" && (
        <>
          <PosRow label="Наличными" value={formatMoney(part ?? 0)} strong />
          <PosRow label="Картой — на терминале" value={calc?.card_rest != null ? formatMoney(calc.card_rest) : "…"} strong />
        </>
      )}
      {method !== "card" && (
        <>
          <PosField
            label="Получено от покупателя"
            money
            reserve
            value={given}
            error={error}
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
          {givenT !== null && calc?.change != null && <PosTotal small label="Сдача" value={formatMoney(calc.change)} />}
        </>
      )}
      {method === "card" && error && <PosError>{error}</PosError>}
      <div className="uk-rmk__actions">
        <PosButton kind="plain" onClick={onClose}>
          Отмена
        </PosButton>
        <PosButton kind="go" disabled={busy} onClick={() => void submit()}>
          Провести оплату
        </PosButton>
      </div>
    </PosModal>
  );
}

function receiptTotals(c: CheckView): [string, string][] {
  const ret = c.kind === "return";
  const out: [string, string][] = [[ret ? "К возврату" : "Итого", formatMoney(c.total)]];
  for (const p of c.payments) {
    out.push([p.method === "cash" ? "Наличными" : "Картой", formatMoney(p.amount)]);
    if (p.cash_given !== null && p.cash_given > 0) out.push(["Получено", formatMoney(p.cash_given)]);
  }
  if (c.change > 0) out.push(["Сдача", formatMoney(c.change)]);
  return out;
}

function receiptLine(l: CheckLineView) {
  return { name: sizeOf(l), qty: l.qty, price: formatMoney(l.price), discount: l.discount > 0 ? formatMoney(l.discount) : undefined, amount: formatMoney(l.amount) };
}

/**
 * «Чек проведён» (в макете окна нет — кассовый вид): итог, получено, сдача крупно; № фискального чека внешней кассы —
 * только цифры (замечание 289); «Печать», «Отправить в WhatsApp», «Готово» (Enter).
 */
function DoneDialog({ env, check, onClose }: { env: PosEnv; check: CheckView; onClose: () => void }) {
  const [look] = useReceiptLook(env.session);
  const after = prefs.afterPay();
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
      setError(errText(env, e, "Не удалось сохранить № фискального чека"));
    }
  };
  const print = async () => {
    setPrinting(true);
    setError(null);
    const err = await printReceipt(() => setPrinting(false));
    setPrinting(false);
    if (err) setError(err);
  };
  useEffect(() => {
    if (after === "print") void print();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEnter(() => void finish(), phone === null);
  const text = [
    env.me.store_name,
    `${ret ? "Возврат" : "Чек"} № ${checkNo(check.kind, check.number)} · ${formatDateTime(check.at)}`,
    ...check.lines.map((l) => `${sizeOf(l)} — ${l.qty} × ${formatMoney(l.price)} = ${formatMoney(l.amount)}`),
    `Итого: ${formatMoney(check.total)}`,
  ].join("\n");
  return (
    <PosModal title={`${ret ? "Возврат" : "Чек"} № ${checkNo(check.kind, check.number)} проведён`} width={520} onClose={() => void finish()}>
      <PosRow label={ret ? "К возврату" : "Итого"} value={formatMoney(check.total)} strong />
      {check.payments.length > 1 && check.payments.map((p) => <PosRow key={p.method} label={p.method === "cash" ? "Наличными" : "Картой"} value={formatMoney(p.amount)} />)}
      {given !== null && <PosRow label="Получено" value={formatMoney(given)} />}
      {check.change > 0 && <PosTotal small label="Сдача" value={formatMoney(check.change)} />}
      <PosField
        label="№ фискального чека (внешняя касса), необязательно"
        size={48}
        inputMode="numeric"
        maxLength={30}
        value={fiscal}
        error={fiscalErr}
        onChange={(e) => {
          const raw = e.target.value;
          setFiscalErr(/\D/.test(raw) ? "В номере фискального чека — только цифры" : null);
          setFiscal(raw.replace(/\D/g, ""));
        }}
      />
      {phone !== null && (
        <PosField
          label="Номер покупателя"
          size={48}
          inputMode="tel"
          placeholder={PHONE_PLACEHOLDER}
          value={phone}
          onChange={(e) => {
            setPhone(e.target.value);
            setError(null);
          }}
        />
      )}
      {error && <PosError>{error}</PosError>}
      <div className="uk-rmk__actions">
        <PosButton kind={after === "print" ? "go" : "plain"} disabled={printing} onClick={() => void print()}>
          {/* После ошибки печати — та же «Печать», не «Повторить» (замечание 367). */}
          Печать
        </PosButton>
        <PosButton
          kind="plain"
          onClick={() => {
            if (phone === null) return setPhone("");
            const digits = phone.replace(/\D/g, "").replace(/^8/, "7");
            if (digits.length < 11) return setError("Введите номер покупателя полностью");
            void openWhatsApp(digits, text).catch(() => setError("Не удалось открыть WhatsApp"));
          }}
        >
          Отправить в WhatsApp
        </PosButton>
        <PosButton kind={after === "print" ? "plain" : "go"} onClick={() => void finish()}>
          Готово
        </PosButton>
      </div>
      <PrintArea className="uk-print-area--receipt">
        <CheckReceipt
          tape={prefs.receiptTape()}
          store={env.me.store_name}
          title={`${ret ? "Возврат" : "Товарный чек"} № ${checkNo(check.kind, check.number)}`}
          barcode={checkCode(check.kind, check.number)}
          meta={[formatDateTime(check.at), `Кассир: ${check.cashier}`, ...(check.seller ? [`Продавец: ${check.seller}`] : []), ...(fiscal.trim() ? [`Фискальный чек: ${fiscal.trim()}`] : [])]}
          lines={check.lines.map(receiptLine)}
          totals={receiptTotals(check)}
          footer={look?.settings.footer || undefined}
          logo={look?.logo}
          size={look?.size}
        />
      </PrintArea>
    </PosModal>
  );
}

/** Ручная скидка на строку — суммой или процентом (замечание 278); проверка сервером до PIN (277); PIN — право «ручная скидка». */
function DiscountDialog({
  env,
  lines,
  sku,
  name,
  rules,
  onClose,
  onApply,
}: {
  env: PosEnv;
  lines: CartLine[];
  sku: string;
  name: string;
  rules: ReturnType<typeof moneyRules>;
  onClose: () => void;
  onApply: (amount: number, by: Confirmation) => void;
}) {
  const [how, setHow] = useState<"sum" | "pct">("sum");
  const [value, setValue] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [amount, setAmount] = useState<number | null>(null);
  const [ask, setAsk] = useState(false);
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
    const p = parsed();
    if (!value.trim()) return;
    if (!p) {
      setErr(how === "sum" ? "Введите сумму скидки" : "Процент — от 0 до 100, до 2 знаков");
      return;
    }
    let live = true;
    const t = window.setTimeout(() => {
      api
        .quote(
          env.session,
          lines.map((x) => (x.sku_id === sku ? { ...p, qty: x.qty } : { sku_id: x.sku_id, qty: x.qty, discount: x.discount })),
        )
        .then((q) => {
          if (!live) return;
          setAmount(q.lines.find((x) => x.sku_id === sku)?.discount ?? null);
          setErr(null);
        })
        .catch((e: unknown) => live && setErr(errText(env, e, "Скидка не подходит") ?? "Скидка не подходит"));
    }, 150);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, how]);
  const next = () => {
    if (amount === null || amount <= 0) return setErr(err ?? (how === "sum" ? "Введите сумму скидки" : "Введите процент скидки"));
    setAsk(true);
  };
  useEnter(next, !ask);
  if (ask && amount !== null)
    return (
      <PosConfirm
        title="Ручная скидка"
        text={`${name}: скидка ${formatMoney(amount)}. Подтверждает сотрудник с правом «ручная скидка».`}
        okLabel="Применить"
        onConfirm={async (by) => onApply(amount, confirmation(by))}
        onClose={onClose}
      />
    );
  return (
    <PosModal title={`Скидка · ${name}`} width={480} onClose={onClose}>
      <PosChoice
        label="Скидка"
        value={how}
        onChange={(h) => {
          setHow(h);
          setValue("");
          setErr(null);
        }}
        options={[
          ["sum", "Суммой, ₸"],
          ["pct", "Процентом, %"],
        ] as const}
      />
      <PosField
        label={how === "sum" ? "Скидка на строку, ₸" : "Скидка на строку, %"}
        money
        value={value}
        error={err}
        onChange={(e) => {
          setValue(e.target.value);
          setErr(null);
        }}
      />
      {amount !== null && amount > 0 && <PosRow label="Скидка на строку" value={formatMoney(amount)} strong />}
      <PosButton kind="go" onClick={next}>
        Дальше — PIN-код
      </PosButton>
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
      .catch((e: unknown) => setError(errText(env, e, "Не удалось загрузить чеки")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const s = pos.shift;
  const returns = list?.filter((c) => c.kind === "return").length ?? 0;
  const digits = q.replace(/\D/g, "");
  const rows = (list ?? []).filter((c) => !digits || CHECK_CODE.test(digits) || String(c.number ?? "").includes(digits));
  const cols: Column<CheckSummary>[] = [
    { key: "time", title: "Время", render: (c) => hhmm(c.at) },
    { key: "no", title: "Чек", render: (c) => <b>№ {checkNo(c.kind, c.number)}</b> },
    { key: "type", title: "Тип", render: (c) => <StatusPill kind={c.kind === "return" ? "warn" : "ok"}>{c.kind === "return" ? "Возврат" : "Продажа"}</StatusPill> },
    { key: "items", title: "Позиций", align: "right", render: (c) => String(c.items) },
    { key: "pay", title: "Оплата", render: (c) => PAY_TEXT[c.pay] ?? "—" },
    { key: "sum", title: "Сумма", align: "right", render: (c) => <b>{c.kind === "return" ? `−${formatMoney(c.total)}` : formatMoney(c.total)}</b> },
  ];
  return (
    <PosModal title="История чеков смены" width={900} onClose={onClose}>
      <PosField
        label="Найти чек"
        hideLabel
        size={48}
        type="search"
        placeholder="Номер чека или скан штрихкода чека"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          if (CHECK_CODE.test(digits))
            void api
              .checkByCode(env.session, digits)
              .then((c) => onOpen(c.id))
              .catch(() => setError(`Чек по штрихкоду ${digits} не найден`));
          else if (rows.length === 1) onOpen(rows[0].id);
        }}
      />
      {s && (
        <div className="uk-rmk__stats">
          <PosStat tone="sale" label={`Продажи · ${s.sales_count} ${plural(s.sales_count, CHECK_FORMS)}`} value={formatMoney(s.sales_total)} />
          <PosStat tone="return" label={`Возвраты · ${returns} ${plural(returns, CHECK_FORMS)}`} value={s.returns_total > 0 ? `−${formatMoney(s.returns_total)}` : formatMoney(0)} />
          <PosStat label="Итог смены" value={formatMoney(s.sales_total - s.returns_total)} />
        </div>
      )}
      {error && <PosError>{error}</PosError>}
      {!list ? (
        <Skeleton />
      ) : list.length === 0 ? (
        <PosNote>Чеков в этой смене ещё нет</PosNote>
      ) : rows.length === 0 ? (
        <PosNote>Чек с таким номером не найден</PosNote>
      ) : (
        <DataTable caption="Чеки смены" columns={cols} rows={rows} rowKey={(c) => c.id} onRowClick={(c) => onOpen(c.id)} rowLabel={(c) => `${c.kind === "return" ? "Возврат" : "Чек"} № ${checkNo(c.kind, c.number)}`} />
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
}: {
  env: PosEnv;
  id: string;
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
      .catch((e: unknown) => setError(errText(env, e, "Не удалось открыть чек")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  const ret = c?.kind === "return";
  const returnable = c && !ret && c.lines.some((l) => l.qty > l.returned_qty) && env.me.permissions.includes("pos.return");
  const cols: Column<CheckLineView>[] = [
    {
      key: "name",
      title: "Товар",
      wrap: true,
      render: (l) => (
        <span className="uk-rmk__item">
          <b>{sizeOf(l)}</b>
          {l.discount > 0 && <small>скидка {formatMoney(l.discount)}</small>}
          {l.returned_qty > 0 && <small>возвращено {l.returned_qty}</small>}
        </span>
      ),
    },
    { key: "qty", title: "Кол-во", align: "right", render: (l) => String(l.qty) },
    { key: "price", title: "Цена", align: "right", render: (l) => formatMoney(l.price) },
    { key: "sum", title: "Сумма", align: "right", render: (l) => <b>{formatMoney(l.amount)}</b> },
  ];
  return (
    <PosModal
      title={c ? `${ret ? "Возврат" : "Чек"} № ${checkNo(c.kind, c.number)}` : "Чек"}
      width={640}
      onClose={onClose}
      head={
        onBack && (
          <PosButton kind="plain" small onClick={onBack}>
            ‹ История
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
              ret ? `Возврат по чеку № ${c.original_number ?? ""}` : "Продажа",
              formatDateTime(c.at),
              ...(c.seller ? [`Продавец: ${c.seller}`] : []),
              `Кассир: ${c.cashier}`,
              ...(c.return_reason ? [`Причина: ${c.return_reason}`] : []),
            ]}
          />
          <DataTable caption="Строки чека" columns={cols} rows={c.lines} rowKey={(l) => l.id} />
          {c.payments.map((p) => (
            <PosRow
              key={p.method}
              label={p.method === "cash" ? `Наличными${p.cash_given ? ` (получено ${formatMoney(p.cash_given)}${p.change ? `, сдача ${formatMoney(p.change)}` : ""})` : ""}` : "Картой"}
              value={formatMoney(p.amount)}
            />
          ))}
          <PosTotal small label="Итого" value={(ret ? "−" : "") + formatMoney(c.total)} />
          {c.fiscal_number && <PosNote small>Фискальный чек: {c.fiscal_number}</PosNote>}
          {c.returns.map((r) => (
            <PosItem
              key={r.id}
              title={`Возврат № ${checkNo("return", r.number)} · ${formatDateTime(r.at)}`}
              sub={`−${formatMoney(r.total)}`}
              action={
                <PosButton kind="soft" onClick={() => onOpen(r.id)}>
                  Открыть
                </PosButton>
              }
            />
          ))}
          {ret && c.original_check_id && (
            <PosItem
              title={`Чек продажи № ${c.original_number ?? ""}`}
              action={
                <PosButton kind="soft" onClick={() => onOpen(c.original_check_id ?? "")}>
                  Открыть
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
                  if (err) setError(err);
                });
              }}
            >
              Печать копии
            </PosButton>
            {returnable && (
              <PosButton kind="return" onClick={() => onReturn(c)}>
                Оформить возврат
              </PosButton>
            )}
          </div>
          <PrintArea className="uk-print-area--receipt">
            <CheckReceipt
              tape={prefs.receiptTape()}
              store={env.me.store_name}
              title={`${ret ? "Возврат" : "Товарный чек"} № ${checkNo(c.kind, c.number)} · копия`}
              barcode={checkCode(c.kind, c.number)}
              meta={[formatDateTime(c.at), `Кассир: ${c.cashier}`, ...(c.seller ? [`Продавец: ${c.seller}`] : [])]}
              lines={c.lines.map(receiptLine)}
              totals={receiptTotals(c)}
              footer={look?.settings.footer || undefined}
              logo={look?.logo}
              size={look?.size}
            />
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
  onClose,
  onDone,
}: {
  env: PosEnv;
  check: CheckView;
  reasons: ReasonView[];
  onClose: () => void;
  onDone: (c: CheckView) => Promise<void>;
}) {
  const open = check.lines.filter((l) => l.qty > l.returned_qty);
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries(open.map((l) => [l.id, l.qty - l.returned_qty])));
  const [reason, setReason] = useState("");
  const [text, setText] = useState("");
  const [ask, setAsk] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const id = useMemo(() => crypto.randomUUID(), []);
  const other = reasons.find((r) => r.id === reason)?.name === OTHER;
  // Сумма к возврату — пропорционально строкам чека; точную считает сервер при проведении (замечание 276).
  const sum = open.reduce((a, l) => a + Math.round((l.amount * (qty[l.id] ?? 0)) / l.qty), 0);
  const how = check.payments.length > 1 ? "тем же способом" : check.payments[0]?.method === "card" ? "на карту" : "наличными";
  const next = () => {
    if (!Object.values(qty).some((v) => v > 0)) return setErr("Выберите, что возвращают");
    if (!reason) return setErr("Выберите причину возврата");
    if (other && !text.trim()) return setErr("Напишите причину своими словами");
    setAsk(true);
  };
  useEnter(next, !ask);
  if (ask)
    return (
      <PosConfirm
        title={`Вернуть ${formatMoney(sum)} ${how}`}
        text={`Возврат по чеку № ${check.number ?? ""}: товар — на склад, деньги — тем же способом оплаты.`}
        okLabel="Вернуть"
        tone="return"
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
    <PosModal title={`Возврат по чеку № ${check.number ?? ""}`} width={640} onClose={onClose}>
      {open.length === 0 && <PosNote>По этому чеку уже всё возвращено.</PosNote>}
      {open.map((l) => (
        <PosItem
          key={l.id}
          title={sizeOf(l)}
          sub={`продано ${l.qty}${l.returned_qty ? `, возвращено ${l.returned_qty}` : ""} · ${formatMoney(l.amount)}`}
          action={
            <PosQty
              label={`Вернуть: ${sizeOf(l)}`}
              value={qty[l.id] ?? 0}
              max={l.qty - l.returned_qty}
              onChange={(v) => {
                setQty((x) => ({ ...x, [l.id]: v }));
                setErr(null);
              }}
            />
          }
        />
      ))}
      <PosLabel htmlFor="pos-ret-reason">Причина возврата</PosLabel>
      <PickList
        id="pos-ret-reason"
        label="Причина возврата"
        value={reason}
        placeholder="Выберите причину"
        options={reasonOptions(reasons)}
        onChange={(v) => {
          setReason(v);
          setErr(null);
        }}
      />
      {other && <PosField label="Причина своими словами" size={44} maxLength={200} value={text} onChange={(e) => setText(e.target.value)} />}
      {err && <PosError>{err}</PosError>}
      <PosButton kind="return" disabled={open.length === 0} onClick={next}>
        Вернуть {formatMoney(sum)} {how}
      </PosButton>
    </PosModal>
  );
}

/** Внесение и изъятие (макет RMK, окно 520 px): выбор рядом, сумма 52 px, причина, примечание; проверки до PIN (277). */
function CashDialog({
  env,
  rules,
  reasons,
  drawer,
  onClose,
  onDone,
}: {
  /** Наличные в кассе сейчас (расчёт сервера) — изъять больше нельзя. */
  drawer: number;
  env: PosEnv;
  rules: ReturnType<typeof moneyRules>;
  reasons: ReasonView[];
  onClose: () => void;
  onDone: (p: PosState, text: string) => void;
}) {
  const [kind, setKind] = useState<"in" | "out">("in");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [comment, setComment] = useState("");
  const [ask, setAsk] = useState(false);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const id = useMemo(() => crypto.randomUUID(), []);
  const list = reasons.filter((r) => r.operation === (kind === "in" ? "cash_in" : "cash_out"));
  const other = list.find((r) => r.id === reason)?.name === OTHER;
  const v = parseMoneyField(amount, rules);
  const next = () => {
    const e: Record<string, string> = {};
    if (v === null || v <= 0) e.amount = "Введите сумму";
    else if (kind === "out" && v > drawer) e.amount = `Изъять можно не больше, чем в кассе: ${formatMoney(drawer)}`;
    if (!reason) e.reason = "Выберите причину";
    else if (other && !comment.trim()) e.comment = "Причина «Другое» — напишите её в примечании";
    setErrs(e);
    if (Object.keys(e).length === 0) setAsk(true);
  };
  useEnter(next, !ask);
  if (ask && v !== null)
    return (
      <PosConfirm
        title={kind === "in" ? `Внесение ${formatMoney(v)}` : `Изъятие ${formatMoney(v)}`}
        okLabel="Провести"
        onConfirm={async (by) => {
          const p = await api.cashOp(env.session, { id, kind, amount: v, reason_id: reason, comment: comment.trim() || null, confirmation: confirmation(by) });
          onDone(p, kind === "in" ? `Внесено ${formatMoney(v)}` : `Изъято ${formatMoney(v)}`);
        }}
        onClose={() => setAsk(false)}
      />
    );
  const clear = (k: string) => setErrs((e) => Object.fromEntries(Object.entries(e).filter(([x]) => x !== k)));
  return (
    <PosModal title="Внесение / изъятие" width={520} onClose={onClose}>
      <PosChoice
        label="Операция"
        value={kind}
        onChange={(k) => {
          setKind(k);
          setReason("");
          setErrs({});
        }}
        options={[
          // Коротко, в одну строку (замечание 375).
          ["in", "Внесение"],
          ["out", "Изъятие"],
        ] as const}
      />
      <PosField
        label="Сумма"
        money
        value={amount}
        error={errs.amount}
        onChange={(e) => {
          setAmount(e.target.value);
          clear("amount");
        }}
      />
      <PosLabel htmlFor="pos-cash-reason">Причина</PosLabel>
      <PickList
        id="pos-cash-reason"
        label="Причина"
        value={reason}
        placeholder="Выберите причину"
        options={reasonOptions(list)}
        onChange={(x) => {
          setReason(x);
          clear("reason");
        }}
      />
      {errs.reason && <PosError>{errs.reason}</PosError>}
      <PosField
        label="Примечание"
        size={44}
        maxLength={300}
        placeholder={other ? "причина своими словами" : "необязательно"}
        value={comment}
        error={errs.comment}
        onChange={(e) => {
          setComment(e.target.value);
          clear("comment");
        }}
      />
      <PosButton kind="go" onClick={next}>
        Провести
      </PosButton>
    </PosModal>
  );
}

/** «+500 ₸ излишек» / «−500 ₸ недостача» / «сходится» — расхождение со знаком и словом (замечание 271). */
function diffText(v: number | null, plus: string, minus: string): string {
  if (v === null) return "";
  if (v === 0) return "сходится";
  return v > 0 ? `+${formatMoney(v)} ${plus}` : `−${formatMoney(-v)} ${minus}`;
}

/**
 * Закрытие смены (макет RMK, окно 560 px): продажи по способам, должно быть в кассе, посчитано — расхождение сразу
 * (считает сервер), причина с «Другое», размен на завтра, Z-отчёт внешней кассы; сначала поля, потом вопросы —
 * «Z-отчёт не введён» (ADR-0040 п. 1) и отложенные чеки (замечания 270–272); «Закрыть смену» 56 px.
 */
function CloseDialog({
  env,
  reasons,
  rules,
  onClose,
  onClosed,
}: {
  env: PosEnv;
  reasons: ReasonView[];
  rules: ReturnType<typeof moneyRules>;
  onClose: () => void;
  onClosed: () => void;
}) {
  const [rep, setRep] = useState<ShiftReport | null>(null);
  const [counted, setCounted] = useState("");
  const [next, setNext] = useState("");
  const [zSum, setZSum] = useState("");
  const [zNo, setZNo] = useState("");
  const [reason, setReason] = useState("");
  const [reasonText, setReasonText] = useState("");
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [ask, setAsk] = useState<"" | "z" | "held">("");
  const [done, setDone] = useState<ShiftReport | null>(null);
  const countedT = counted.trim() ? parseMoneyField(counted, rules) : null;
  const zT = zSum.trim() ? parseMoneyField(zSum, rules) : null;
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => {
      api
        .shiftReport(env.session, { counted: countedT, z_sum: zT })
        .then((r) => live && setRep(r))
        .catch((e: unknown) => live && setErrs({ form: errText(env, e, "Не удалось загрузить итоги смены") ?? "" }));
    }, 150);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countedT, zT]);
  const diffReasons = reasons.filter((r) => r.operation === "cash_diff");
  const other = diffReasons.find((r) => r.id === reason)?.name === OTHER;
  const diff = countedT !== null ? (rep?.cash_diff ?? null) : null;
  const field = (k: string, set: (x: string) => void) => (x: string) => {
    set(x);
    setAsk("");
    setErrs((e) => Object.fromEntries(Object.entries(e).filter(([key]) => key !== k && key !== "form")));
  };
  const check = (): boolean => {
    const e: Record<string, string> = {};
    if (countedT === null) e.counted = "Посчитайте наличные в кассе";
    if (next.trim() && parseMoneyField(next, rules) === null) e.next = "Размен на завтра — сумма";
    if (zSum.trim() && zT === null) e.z = "Сумма Z-отчёта — числом";
    if (diff !== null && diff !== 0 && !reason) e.reason = "Расхождение — выберите причину";
    if (other && !reasonText.trim()) e.reason = "Напишите причину своими словами";
    setErrs(e);
    return Object.keys(e).length === 0;
  };
  const close = async () => {
    try {
      const r = await api.closeShift(env.session, {
        cash_counted: countedT ?? 0,
        // Размен на завтра не ввели — в кассе остаётся всё посчитанное, оно и размен новой смены (замечание 354).
        cash_next: next.trim() ? (parseMoneyField(next, rules) ?? 0) : (countedT ?? 0),
        diff_reason_id: reason || null,
        diff_comment: other ? reasonText.trim() : null,
        z_sum: zT,
        z_number: zNo.trim() || null,
        drop_held: true,
      });
      setDone(r);
    } catch (e) {
      setAsk("");
      setErrs({ form: errText(env, e, "Не удалось закрыть смену") ?? "" });
    }
  };
  const go = (from: "" | "z" | "held") => {
    if (from === "" && !check()) return;
    if (from === "" && zT === null) return setAsk("z");
    if ((from === "" || from === "z") && rep && rep.held > 0) return setAsk("held");
    void close();
  };
  useEnter(() => (done ? onClosed() : go("")), ask === "");
  if (done)
    return (
      <PosModal title={`Смена № ${done.shift.number} закрыта`} width={560} onClose={onClosed}>
        <PosRow label="Выручка программы" value={formatMoney(done.revenue)} strong />
        <PosRow label="Наличные" value={diffText(done.cash_diff, "излишек", "недостача")} />
        {done.z_sum === null && <PosNotice kind="error">Z-отчёт не введён — его можно дописать в «Деньги › Касса», в карточке смены</PosNotice>}
        <PosButton kind="go" onClick={onClosed}>
          Готово
        </PosButton>
      </PosModal>
    );
  return (
    <PosModal title="Закрытие смены" width={560} onClose={onClose}>
      {!rep ? (
        errs.form ? <PosError>{errs.form}</PosError> : <Skeleton />
      ) : (
        <>
          <PosRow label="Продажи" value={`${rep.shift.sales_count} ${plural(rep.shift.sales_count, CHECK_FORMS)} · ${formatMoney(rep.shift.sales_total)}`} strong />
          <PosRow label="картой" value={formatMoney(rep.sales_card)} />
          <PosRow label="наличными" value={formatMoney(rep.sales_cash)} />
          <PosRow label="возвраты" value={formatMoney(rep.shift.returns_total)} />
          {(rep.cash_in > 0 || rep.cash_out > 0) && <PosRow label="внесено / изъято" value={`${formatMoney(rep.cash_in)} / ${formatMoney(rep.cash_out)}`} />}
          <PosRow label="Должно быть в кассе" value={formatMoney(rep.cash_expected)} strong />
          <PosField label="Посчитайте наличные в кассе" strong money placeholder="сколько по факту" value={counted} error={errs.counted} onChange={(e) => field("counted", setCounted)(e.target.value)} />
          {diff !== null && <PosRow label="Расхождение" value={diffText(diff, "излишек", "недостача")} strong />}
          {diff !== null && diff !== 0 && (
            <>
              <PosLabel htmlFor="pos-diff-reason">Причина расхождения</PosLabel>
              <PickList id="pos-diff-reason" label="Причина расхождения" value={reason} placeholder="Выберите причину" options={reasonOptions(diffReasons)} onChange={field("reason", setReason)} />
              {other && <PosField label="Причина своими словами" size={44} maxLength={300} value={reasonText} onChange={(e) => field("reason", setReasonText)(e.target.value)} />}
              {errs.reason && <PosError>{errs.reason}</PosError>}
            </>
          )}
          <PosField
            label="Оставить на размен на завтра"
            strong
            size={48}
            money
            placeholder={countedT !== null ? `всё посчитанное — ${formatMoney(countedT)}` : "всё посчитанное"}
            value={next}
            error={errs.next}
            onChange={(e) => field("next", setNext)(e.target.value)}
          />
          <PosField label="Z-отчёт внешней кассы: сумма" strong size={48} money value={zSum} error={errs.z} onChange={(e) => field("z", setZSum)(e.target.value)} />
          {zT !== null && rep.z_diff !== null && <PosRow label="Z-отчёт и продажи программы" value={diffText(rep.z_diff, "больше в Z-отчёте", "меньше в Z-отчёте")} />}
          <PosField label="Z-отчёт: номер" strong size={44} maxLength={40} value={zNo} onChange={(e) => setZNo(e.target.value)} />
          {errs.form && <PosError>{errs.form}</PosError>}
          {ask === "z" && (
            <PosAsk
              text="Z-отчёт внешней кассы не введён. Закрыть смену без него? Его можно дописать в «Деньги › Касса», в карточке смены."
              okLabel="Закрыть без Z-отчёта"
              onYes={() => go("z")}
              onNo={() => setAsk("")}
            />
          )}
          {ask === "held" && (
            <PosAsk text={`Отложенных чеков: ${rep.held}. Они удалятся. Закрыть смену?`} okLabel="Удалить и закрыть" onYes={() => go("held")} onNo={() => setAsk("")} />
          )}
          {/* Главная кнопка окна — как «Провести оплату», а не своя чёрная (замечание 319). */}
          <div className="uk-rmk__actions">
            <PosButton kind="plain" onClick={onClose}>
              Отмена
            </PosButton>
            <PosButton kind="go" onClick={() => go("")}>
              Закрыть смену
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
      .catch((e: unknown) => setErr(errText(env, e, "Не удалось загрузить отчёт о смене")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const s = rep?.shift;
  const rows: [string, string][] = rep && s
    ? [
        ["Смена", `№ ${s.number}, с ${hhmm(s.opened_at)}`],
        ["Продажи", `${formatMoney(s.sales_total)} · ${s.sales_count} ${plural(s.sales_count, CHECK_FORMS)}`],
        ["Возвраты", s.returns_total > 0 ? `−${formatMoney(s.returns_total)}` : formatMoney(0)],
        ["Выручка", formatMoney(rep.revenue)],
        ["Наличными", formatMoney(rep.sales_cash - rep.returns_cash)],
        ["Картой", formatMoney(rep.sales_card - rep.returns_card)],
        ["В кассе по программе", formatMoney(rep.cash_expected)],
      ]
    : [];
  return (
    <PosModal title="Отчёт о смене" width={520} onClose={onClose}>
      {!rep && !err && <Skeleton />}
      {err && <PosError>{err}</PosError>}
      {rows.map(([label, value]) => (
        <PosRow key={label} label={label} value={value} strong={label === "Выручка"} />
      ))}
      {rep && <PosNote small>Это не фискальный X-отчёт — сведения программы о смене.</PosNote>}
      <div className="uk-rmk__actions">
        <PosButton kind="plain" onClick={onClose}>
          Закрыть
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
          Печать
        </PosButton>
      </div>
      {rep && s && (
        <PrintArea className="uk-print-area--receipt">
          <CheckReceipt tape={prefs.receiptTape()} logo={look?.logo} size={look?.size} store={env.me.store_name} title={`Отчёт о смене № ${s.number}`} meta={[formatDateTime(new Date().toISOString()), "Не фискальный документ"]} lines={[]} totals={rows.slice(1)} />
        </PrintArea>
      )}
    </PosModal>
  );
}

/** Состав смены (макет RMK, окно 520 px): строки с «Окончание работы» и вопросом, бейдж или PIN — начало работы. */
function CrewDialog({ env, pos, setPos, onClose }: { env: PosEnv; pos: PosState; setPos: (p: PosState) => void; onClose: () => void }) {
  const [leave, setLeave] = useState<{ id: string; name: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <PosModal title="Состав смены" width={520} onClose={onClose}>
      {pos.staff.map((s) => (
        <PosStaff
          key={s.user_id}
          name={s.name}
          note={`с ${hhmm(s.started_at)}`}
          action={
            <PosButton kind="plain" small onClick={() => setLeave({ id: s.user_id, name: s.name })}>
              Окончание работы
            </PosButton>
          }
        />
      ))}
      {leave && (
        <PosAsk
          text={`${leave.name} заканчивает работу?`}
          onNo={() => setLeave(null)}
          onYes={() =>
            void api
              .endStaff(env.session, leave.id)
              .then((p) => {
                setPos(p);
                setLeave(null);
              })
              .catch((e: unknown) => setErr(errText(env, e, "Не удалось")))
          }
        />
      )}
      {err && <PosError>{err}</PosError>}
      <PosNote>Для регистрации начала работы сотрудник сканирует свой бейдж или вводит PIN-код</PosNote>
      <BadgeField skip={pos.staff.map((s) => s.user_id)} onBy={async (by) => setPos(await api.addStaff(env.session, by))} />
      <PosNote small>Начало и окончание работы сразу попадают в табель. При закрытии смены окончание работы регистрируется автоматически у всех, кто на смене.</PosNote>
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
  const [list, setList] = useState<CheckSummary[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const open = async (id: string) => {
    try {
      onOpen(await api.posCheck(env.session, id));
    } catch (e) {
      setErr(errText(env, e, "Не удалось открыть чек"));
    }
  };
  const byCode = async (code: string) => {
    try {
      onOpen(await api.checkByCode(env.session, code));
    } catch {
      setErr(`Чек по штрихкоду ${code} не найден`);
    }
  };
  // Подходящие чеки — при наборе номера; дата — необязательный уточнитель (ТЗ §9.1, замечание 327).
  useEffect(() => {
    const n = text.trim().replace(/\D/g, "");
    const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(date.trim());
    if (CHECK_CODE.test(n) || (!n && !m)) {
      setList(null);
      return;
    }
    let live = true;
    const t = window.setTimeout(() => {
      api
        .searchChecks(env.session, { number: n ? Number(n) : null, date: m ? `${m[3]}-${m[2]}-${m[1]}` : null })
        .then((r) => live && setList(r))
        .catch((e: unknown) => live && setErr(errText(env, e, "Не удалось найти чек")));
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, date]);
  const enter = () => {
    const n = text.trim().replace(/\D/g, "");
    if (CHECK_CODE.test(n)) return void byCode(n);
    if (date.trim() && dateError(date)) return;
    if (list && list.length > 0) return void open(list[0].id);
    if (!n && !date.trim()) setErr("Введите номер чека или отсканируйте штрихкод");
  };
  useEnter(enter);
  useScanner((code) => void byCode(code));
  return (
    <PosModal title="Возврат: найти чек" width={520} onClose={onClose}>
      <PosField
        label="Номер чека или скан"
        size={48}
        inputMode="numeric"
        value={text}
        error={err}
        onChange={(e) => {
          setText(e.target.value);
          setErr(null);
        }}
      />
      <PosDateField
        label="Дата покупки, необязательно"
        value={date}
        max={todayIso()}
        error={date.length >= 10 || /[^\d.]/.test(date) ? dateError(date) : null}
        onChange={(v) => {
          setDate(v);
          setErr(null);
        }}
      />
      {list !== null &&
        (list.length === 0 ? (
          <PosNote>Чеков не найдено</PosNote>
        ) : (
          <div role="listbox" aria-label="Подходящие чеки">
            {list.slice(0, 8).map((c) => (
              <PosItem
                key={c.id}
                title={`Чек № ${c.number ?? ""} · ${formatDateTime(c.at)}`}
                sub={`${c.items} ${plural(c.items, PAIR_FORMS)} · ${formatMoney(c.total)}`}
                onOpen={() => void open(c.id)}
              />
            ))}
          </div>
        ))}
    </PosModal>
  );
}
