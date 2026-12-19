import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Banner,
  Button,
  CheckReceipt,
  ConfirmDialog,
  DataTable,
  Dialog,
  EmptyState,
  IconButton,
  Icon,
  MoneyInput,
  PickList,
  Pill,
  PosCard,
  PosRow,
  PosScreen,
  PosTotal,
  ProductSearch,
  QtyStepper,
  Segmented,
  Skeleton,
  StatusPill,
  Toast,
  formatMoney,
  moneyRules,
  openWhatsApp,
  parseMoneyField,
  plural,
  printPage,
  useNumbers,
  useScanner,
  type ConfirmBy,
  type Column,
} from "@retail/ui-kit";
import {
  api,
  RequestError,
  type CartLineInput,
  type CheckSummary,
  type CheckView,
  type Confirmation,
  type Me,
  type PosState,
  type QuoteView,
  type ReasonView,
  type ShiftReport,
  type StockProduct,
} from "../../api/client";
import { prefs } from "../../app/prefs";
import { PrintArea } from "../../app/PrintArea";

/**
 * РМК (ТЗ §9.1; макет RMK; ADR-0038): открытие смены → продажа (скан или поиск → корзина → оплата → «Чек проведён»)
 * → возврат по чеку → отложенные → история → внесение и изъятие → закрытие смены. Суммы, скидки, сдачу и остаток
 * картой считает сервер; экран только показывает его ответ.
 */
export interface PosEnv {
  session: string;
  me: Me;
  onLock: (reason: string | null) => void;
}

const CHECK_FORMS: [string, string, string] = ["чек", "чека", "чеков"];
const PAIR_FORMS: [string, string, string] = ["позиция", "позиции", "позиций"];

type Modal =
  | { kind: "pay" }
  | { kind: "done"; check: CheckView }
  | { kind: "held" }
  | { kind: "history" }
  | { kind: "check"; id: string }
  | { kind: "cash" }
  | { kind: "close" }
  | { kind: "crew" }
  | { kind: "discount"; sku: string }
  | { kind: "nostock" }
  | { kind: "return"; check: CheckView };

function errText(env: PosEnv, e: unknown, fallback: string): string | null {
  if (e instanceof RequestError && e.status === 401) {
    env.onLock(null);
    return null;
  }
  if (e instanceof RequestError && e.offline) return null;
  return e instanceof RequestError ? e.message : fallback;
}

function confirmation(by: ConfirmBy): Confirmation {
  return by.by === "pin" ? { by: "pin", pin: by.pin, user_id: by.user_id } : { by: "badge", code: by.code };
}

function hhmm(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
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
  if (!pos) return <Skeleton />;
  if (!pos.shift) return <OpenShift env={env} pos={pos} onOpened={setPos} />;
  return <Sale env={env} pos={pos} setPos={setPos} reasons={reasons} />;
}

/** Открытие смены (макет RMK, «Открытие смены»): кто на смене, наличные на начало с подстановкой размена. */
function OpenShift({ env, pos, onOpened }: { env: PosEnv; pos: PosState; onOpened: (p: PosState) => void }) {
  const rules = moneyRules(useNumbers());
  const [cash, setCash] = useState(pos.cash_suggested !== null ? String(pos.cash_suggested / 100) : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const open = async () => {
    const v = cash.trim() === "" ? 0 : parseMoneyField(cash, rules);
    if (v === null) return setError("Введите сумму наличных в кассе");
    setBusy(true);
    setError(null);
    try {
      onOpened(await api.openShift(env.session, v));
    } catch (e) {
      setError(errText(env, e, "Не удалось открыть смену"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <PosScreen
      mode="sale"
      bar={
        <>
          <IconButton label="На главную" onClick={() => (window.location.hash = "#/home")}>
            <Icon name="back" />
          </IconButton>
          <h1>Открытие смены</h1>
        </>
      }
      main={
        <PosCard label="Кто на смене">
          <b>Кто на смене</b>
          <span>Каждый сотрудник регистрирует начало работы: сканирует бейдж или вводит PIN-код. Первый открывает смену. Табель заполняется автоматически.</span>
          <PosRow label={`✓ ${env.me.display_name}`} value="откроет смену" />
        </PosCard>
      }
      side={
        <PosCard label="Наличные на начало">
          <label htmlFor="pos-cash-start">
            <b>Наличные в кассе на начало (размен)</b>
          </label>
          <MoneyInput id="pos-cash-start" aria-label="Наличные в кассе на начало" value={cash} onChange={setCash} />
          {pos.cash_suggested !== null && <span>Прошлую смену закрыли с разменом {formatMoney(pos.cash_suggested)} — подставлено автоматически</span>}
          {error && (
            <span className="uk-sp__err" role="alert">
              {error}
            </span>
          )}
          <Button variant="primary" size="lg" disabled={busy} onClick={() => void open()}>
            Открыть смену
          </Button>
        </PosCard>
      }
      tiles={null}
    />
  );
}

interface CartLine extends CartLineInput {
  /** Чем подтверждена ручная скидка строки. */
  by?: Confirmation;
}

function Sale({ env, pos, setPos, reasons }: { env: PosEnv; pos: PosState; setPos: (p: PosState) => void; reasons: ReasonView[] }) {
  const shift = pos.shift;
  const rules = moneyRules(useNumbers());
  const [lines, setLines] = useState<CartLine[]>([]);
  const [quote, setQuote] = useState<QuoteView | null>(null);
  const [checkId, setCheckId] = useState<string>(() => crypto.randomUUID());
  const [seller, setSeller] = useState<string>("");
  const [pay, setPay] = useState<"cash" | "card" | "mixed">("card");
  const [modal, setModal] = useState<Modal | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [noStock, setNoStock] = useState<Confirmation | null>(null);
  const can = (p: string) => env.me.permissions.includes(p);

  // Корзина — расчёт сервера при каждом изменении.
  useEffect(() => {
    if (lines.length === 0) {
      setQuote(null);
      return;
    }
    let live = true;
    const t = window.setTimeout(() => {
      api
        .quote(env.session, lines.map(({ sku_id, qty, discount }) => ({ sku_id, qty, discount })))
        .then((q) => {
          if (live) {
            setQuote(q);
            setError(null);
          }
        })
        .catch((e: unknown) => live && setError(errText(env, e, "Не удалось посчитать чек")));
    }, 100);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, env.session]);

  const add = (sku: string, label: string) => {
    setLines((ls) => {
      const i = ls.findIndex((l) => l.sku_id === sku);
      if (i < 0) return [...ls, { sku_id: sku, qty: 1, discount: 0 }];
      return ls.map((l, k) => (k === i ? { ...l, qty: l.qty + 1 } : l));
    });
    setNoStock(null);
    setToast(`Добавлено: ${label}`);
  };
  // Скан штрихкода — в корзину, повторный — +1 (ТЗ §9.1).
  const scan = async (code: string) => {
    try {
      const b = await api.barcode(env.session, code);
      add(b.sku_id, `${b.name} · ${b.size_label ?? "—"}`);
    } catch (e) {
      setToast(errText(env, e, "Штрихкод не найден") ?? "Штрихкод не найден");
    }
  };
  useScanner((code) => void scan(code), modal === null);

  const reset = () => {
    setLines([]);
    setQuote(null);
    setNoStock(null);
    setCheckId(crypto.randomUUID());
  };
  const refresh = async () => setPos(await api.posState(env.session));

  const payNow = () => {
    if (!quote) return;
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
      setToast("Чек отложен. Продолжить — кнопка «Отложенные»");
    } catch (e) {
      setError(errText(env, e, "Не удалось отложить чек"));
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
      setError(errText(env, e, "Не удалось открыть отложенный чек"));
    }
  };

  const cartColumns: Column<CartLine>[] = [
    { key: "n", title: "№", render: (l) => String(lines.indexOf(l) + 1) },
    {
      key: "name",
      title: "Товар",
      render: (l) => {
        const v = quote?.lines.find((x) => x.sku_id === l.sku_id);
        return (
          <span className="uk-rmk__item">
            <b>
              {v?.name ?? "…"} · {v?.size_label ?? "—"}
            </b>
          </span>
        );
      },
    },
    {
      key: "stock",
      title: "В магазине",
      render: (l) => {
        const v = quote?.lines.find((x) => x.sku_id === l.sku_id);
        if (!v) return "";
        if (v.stock < l.qty) return <StatusPill kind="warn">нет на складе</StatusPill>;
        return v.stock === l.qty ? "последняя штука" : `ещё ${v.stock - l.qty}`;
      },
    },
    {
      key: "qty",
      title: "Кол-во",
      render: (l) => (
        <QtyStepper
          label={`Количество: ${quote?.lines.find((x) => x.sku_id === l.sku_id)?.name ?? ""}`}
          value={l.qty}
          onChange={(v) => setLines((ls) => ls.map((x) => (x.sku_id === l.sku_id ? { ...x, qty: Math.max(1, v) } : x)))}
        />
      ),
    },
    { key: "price", title: "Цена", align: "right", render: (l) => formatMoney(quote?.lines.find((x) => x.sku_id === l.sku_id)?.price ?? 0) },
    {
      key: "disc",
      title: "Скидка",
      align: "right",
      render: (l) =>
        l.discount > 0 ? (
          `−${formatMoney(l.discount)}`
        ) : can("pos.discount.manual") ? (
          <Button variant="text" onClick={() => setModal({ kind: "discount", sku: l.sku_id })}>
            Скидка
          </Button>
        ) : (
          ""
        ),
    },
    { key: "sum", title: "Сумма", align: "right", render: (l) => <b>{formatMoney(quote?.lines.find((x) => x.sku_id === l.sku_id)?.amount ?? 0)}</b> },
    {
      key: "x",
      title: "",
      render: (l) => (
        <IconButton label={`Убрать из чека: ${quote?.lines.find((x) => x.sku_id === l.sku_id)?.name ?? ""}`} onClick={() => setLines((ls) => ls.filter((x) => x.sku_id !== l.sku_id))}>
          <Icon name="close" />
        </IconButton>
      ),
    },
  ];

  const count = lines.reduce((a, l) => a + l.qty, 0);
  const total = quote?.total ?? 0;
  return (
    <>
      <PosScreen
        mode="sale"
        bar={
          <>
            <IconButton label="На главную" onClick={() => (window.location.hash = "#/home")}>
              <Icon name="back" />
            </IconButton>
            <h1>РМК · Продажа</h1>
            {shift && (
              <span>
                Смена № {shift.number} с {hhmm(shift.opened_at)} · в кассе {formatMoney(shift.cash_now)}
              </span>
            )}
            <span>
              На смене: <b>{pos.staff.map((s) => s.name).join(", ") || "никого"}</b>
            </span>
            <Button variant="secondary" onClick={() => setModal({ kind: "crew" })}>
              + Добавить
            </Button>
            <span className="uk-rmk__bar-fill" />
            {can("pos.shift.open_close") && (
              <Button variant="secondary" onClick={() => setModal({ kind: "close" })}>
                Закрыть смену
              </Button>
            )}
          </>
        }
        main={
          <>
            <ProductSearch<StockProduct>
              label="Сканер или поиск товара"
              placeholder="Отсканируйте товар или начните вводить название или артикул"
              search={(q) => api.searchProducts(env.session, q)}
              exact={(p, q) => p.article.toLowerCase() === q.toLowerCase() || p.skus.some((s) => s.barcode === q)}
              keyOf={(p) => p.product_id}
              onPick={(p) => {
                const s = p.skus.find((x) => x.qty > 0) ?? p.skus[0];
                if (s) add(s.sku_id, `${p.name} · ${s.size_label ?? "—"}`);
              }}
              onCode={(code) => void scan(code)}
              renderRow={(p, done) => (
                <span className="uk-rmk__found">
                  <b>{p.name}</b> <span>арт. {p.article} · {formatMoney(p.sale_price)}</span>
                  <span className="uk-rmk__sizes">
                    {p.skus.map((s) => (
                      <Pill
                        key={s.sku_id}
                        aria-label={`${p.name}, размер ${s.size_label ?? "—"}`}
                        onClick={() => {
                          add(s.sku_id, `${p.name} · ${s.size_label ?? "—"}`);
                          done();
                        }}
                      >
                        {`${s.size_label ?? "—"}${s.qty > 0 ? ` · ${s.qty}` : ""}`}
                      </Pill>
                    ))}
                  </span>
                </span>
              )}
            />
            {error && <Banner kind="error">{error}</Banner>}
            {lines.length === 0 ? (
              <div className="uk-rmk__empty">
                <EmptyState text="Отсканируйте товар или найдите его по названию или артикулу" />
              </div>
            ) : (
              <DataTable caption="Чек" columns={cartColumns} rows={lines} rowKey={(l) => l.sku_id} />
            )}
          </>
        }
        side={
          <>
            <PosCard label="Продавец">
              <PickList
                label="Продавец"
                value={seller}
                placeholder="не выбран"
                options={[["", "не выбран"], ...pos.staff.map((s): [string, string] => [s.user_id, s.name])]}
                onChange={setSeller}
              />
            </PosCard>
            <PosCard label="Итоги">
              <PosRow label="Позиций" value={String(count)} />
              <PosRow label="Скидка" value={quote && quote.discount_total > 0 ? `−${formatMoney(quote.discount_total)}` : formatMoney(0)} />
              <PosTotal label="Итого" value={formatMoney(total)} />
            </PosCard>
            <Segmented
              label="Способ оплаты"
              value={pay}
              onChange={setPay}
              options={[
                ["cash", "Наличные"],
                ["card", "Карта"],
                ["mixed", "Смешанная"],
              ] as const}
            />
            <Button variant="primary" size="lg" disabled={!quote || lines.length === 0} onClick={payNow}>
              Оплатить {formatMoney(total)}
            </Button>
          </>
        }
        tiles={
          <>
            <Button variant="secondary" size="lg" onClick={() => setModal({ kind: "history" })}>
              Возврат
            </Button>
            <Button variant="secondary" size="lg" onClick={() => setModal({ kind: "held" })}>
              Отложенные · {pos.held.length}
            </Button>
            <Button variant="secondary" size="lg" onClick={() => setModal({ kind: "history" })}>
              История
            </Button>
            {can("pos.cash_in_out") && (
              <Button variant="secondary" size="lg" onClick={() => setModal({ kind: "cash" })}>
                Внесение / изъятие
              </Button>
            )}
          </>
        }
      />
      {modal?.kind === "pay" && quote && (
        <PayDialog
          env={env}
          method={pay}
          quote={quote}
          lines={lines}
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
            await refresh();
            setModal({ kind: "done", check: c });
          }}
        />
      )}
      {modal?.kind === "done" && <DoneDialog env={env} check={modal.check} onClose={() => setModal(null)} />}
      {modal?.kind === "nostock" && quote && (
        <ConfirmDialog
          title="Нет на складе"
          text={`Нет на складе: ${quote.shortages.map((s) => `${s.name}, размер ${s.size_label ?? "—"}`).join("; ")}. Продать всё равно? Подтверждает сотрудник с правом «Продажа без остатка».`}
          okLabel="Продать"
          danger={false}
          onConfirm={async (by) => {
            setNoStock(confirmation(by));
            setModal({ kind: "pay" });
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "discount" && (
        <DiscountDialog
          rules={rules}
          name={quote?.lines.find((x) => x.sku_id === modal.sku)?.name ?? ""}
          onClose={() => setModal(null)}
          onApply={(amount, by) => {
            setLines((ls) => ls.map((x) => (x.sku_id === modal.sku ? { ...x, discount: amount, by } : x)));
            setModal(null);
          }}
        />
      )}
      {modal?.kind === "held" && (
        <Dialog title="Отложенные чеки" onClose={() => setModal(null)}>
          <span>Отложите чек, чтобы обслужить следующего покупателя, и продолжите его позже.</span>
          <Button variant="secondary" disabled={lines.length === 0} onClick={() => void hold()}>
            Отложить текущий чек ({formatMoney(total)})
          </Button>
          {pos.held.length === 0 ? (
            <EmptyState text="Отложенных чеков нет" />
          ) : (
            pos.held.map((h) => (
              <PosCard key={h.id}>
                <PosRow label={`Отложен в ${hhmm(h.at)} · ${formatMoney(h.total)}`} value={`${h.items} ${plural(h.items, PAIR_FORMS)}`} />
                <Button variant="secondary" onClick={() => void resume(h)}>
                  Продолжить
                </Button>
              </PosCard>
            ))
          )}
        </Dialog>
      )}
      {modal?.kind === "history" && <HistoryDialog env={env} onOpen={(id) => setModal({ kind: "check", id })} onClose={() => setModal(null)} />}
      {modal?.kind === "check" && (
        <CheckDialog
          env={env}
          id={modal.id}
          onBack={() => setModal({ kind: "history" })}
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
      {toast && <Toast message={toast} onDone={() => setToast(null)} />}
    </>
  );
}

/** Оплата: наличные (получено, сдача), карта, смешанная (наличная часть, остаток картой) — суммы считает сервер. */
function PayDialog({
  env,
  method,
  quote,
  lines,
  rules,
  onClose,
  onPaid,
}: {
  env: PosEnv;
  method: "cash" | "card" | "mixed";
  quote: QuoteView;
  lines: CartLineInput[];
  rules: ReturnType<typeof moneyRules>;
  onClose: () => void;
  onPaid: (pays: { method: string; amount: number; cash_given: number | null }[]) => Promise<void>;
}) {
  const [given, setGiven] = useState("");
  const [part, setPart] = useState("");
  const [calc, setCalc] = useState<QuoteView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const givenT = given.trim() ? parseMoneyField(given, rules) : null;
  const partT = part.trim() ? parseMoneyField(part, rules) : null;
  useEffect(() => {
    if (method === "card") return;
    let live = true;
    const t = window.setTimeout(() => {
      api
        .quote(env.session, lines, { cash_given: givenT, cash_part: method === "mixed" ? partT : null })
        .then((q) => live && setCalc(q))
        .catch((e: unknown) => live && setError(errText(env, e, "Не удалось посчитать")));
    }, 100);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [givenT, partT, method]);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (method === "card") await onPaid([{ method: "card", amount: quote.total, cash_given: null }]);
      else if (method === "cash") await onPaid([{ method: "cash", amount: quote.total, cash_given: givenT }]);
      else {
        if (partT === null || !calc || calc.card_rest === null) throw new RequestError(422, "validation", "Введите, сколько наличными");
        const pays = [
          ...(partT > 0 ? [{ method: "cash", amount: partT, cash_given: givenT }] : []),
          ...(calc.card_rest > 0 ? [{ method: "card", amount: calc.card_rest, cash_given: null }] : []),
        ];
        await onPaid(pays);
      }
    } catch (e) {
      setError(errText(env, e, "Не удалось провести оплату"));
    } finally {
      setBusy(false);
    }
  };
  const bills = [500_000, 1_000_000, 2_000_000];
  return (
    <Dialog title={`Оплата · ${formatMoney(quote.total)}`} onClose={onClose}>
      {method === "mixed" && (
        <>
          <label htmlFor="pos-part">Наличными</label>
          <MoneyInput id="pos-part" aria-label="Наличными" value={part} onChange={setPart} />
          {calc?.card_rest != null && <PosRow label="Остаток картой" value={formatMoney(calc.card_rest)} strong />}
        </>
      )}
      {method !== "card" && (
        <>
          <label htmlFor="pos-given">Получено от покупателя</label>
          <MoneyInput id="pos-given" aria-label="Получено от покупателя" value={given} onChange={setGiven} />
          <span className="uk-rmk__sizes">
            <Pill onClick={() => setGiven("")}>Без сдачи</Pill>
            {bills
              .filter((b) => b >= (method === "mixed" ? (partT ?? 0) : quote.total))
              .map((b) => (
                <Pill key={b} onClick={() => setGiven(String(b / 100))}>
                  {formatMoney(b)}
                </Pill>
              ))}
          </span>
          {givenT !== null && calc && <PosRow label="Сдача" value={calc.change === null ? "получено меньше суммы" : formatMoney(calc.change)} strong />}
        </>
      )}
      {method === "card" && <span>Проведите оплату на терминале банка на {formatMoney(quote.total)}.</span>}
      {error && (
        <span className="uk-sp__err" role="alert">
          {error}
        </span>
      )}
      <Button variant="primary" size="lg" disabled={busy} onClick={() => void submit()}>
        Провести оплату
      </Button>
    </Dialog>
  );
}

/** «Чек проведён»: № фискального чека внешней кассы (необязательно), «Печать», «Отправить в WhatsApp», «Готово». */
function DoneDialog({ env, check, onClose }: { env: PosEnv; check: CheckView; onClose: () => void }) {
  const after = prefs.afterPay();
  const [fiscal, setFiscal] = useState(check.fiscal_number ?? "");
  const [printing, setPrinting] = useState(false);
  const [phone, setPhone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ret = check.kind === "return";
  const save = async () => {
    if ((check.fiscal_number ?? "") !== fiscal.trim()) await api.setFiscal(env.session, check.id, fiscal.trim() || null);
  };
  const print = async () => {
    setPrinting(true);
    try {
      await printPage(() => setPrinting(false), { widthMm: 80, heightMm: 200, marginsMm: [0, 0, 0, 0] });
    } catch (e) {
      setPrinting(false);
      setError(e instanceof Error ? e.message : "Печать не удалась");
    }
  };
  useEffect(() => {
    if (after === "print") void print();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const text = [
    env.me.store_name,
    `${ret ? "Возврат" : "Чек"} № ${check.number ?? ""} · ${new Date(check.at).toLocaleString("ru-RU")}`,
    ...check.lines.map((l) => `${l.name} · ${l.size_label ?? "—"} — ${l.qty} × ${formatMoney(l.price)} = ${formatMoney(l.amount)}`),
    `Итого: ${formatMoney(check.total)}`,
  ].join("\n");
  return (
    <Dialog title={`${ret ? "Возврат" : "Чек"} № ${check.number ?? ""} проведён`} onClose={() => void save().then(onClose)}>
      <PosRow label={ret ? "К возврату" : "Итого"} value={formatMoney(check.total)} strong />
      {check.change > 0 && <PosRow label="Сдача" value={formatMoney(check.change)} strong />}
      <label htmlFor="pos-fiscal">№ фискального чека (внешняя касса), необязательно</label>
      <input id="pos-fiscal" className="uk-fp__input" maxLength={60} value={fiscal} onChange={(e) => setFiscal(e.target.value)} />
      {phone !== null && (
        <>
          <label htmlFor="pos-wa">Номер покупателя</label>
          <input id="pos-wa" className="uk-fp__input" inputMode="tel" placeholder="+7 7__ ___ __ __" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </>
      )}
      {error && (
        <span className="uk-sp__err" role="alert">
          {error}
        </span>
      )}
      <span className="uk-rmk__sizes">
        <Button variant={after === "print" ? "primary" : "secondary"} disabled={printing} onClick={() => void print()}>
          Печать
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            if (phone === null) return setPhone("");
            const digits = phone.replace(/\D/g, "").replace(/^8/, "7");
            if (digits.length < 11) return setError("Введите номер покупателя полностью");
            void openWhatsApp(digits, text).catch(() => setError("Не удалось открыть WhatsApp"));
          }}
        >
          Отправить в WhatsApp
        </Button>
        <Button variant={after === "print" ? "secondary" : "primary"} onClick={() => void save().then(onClose)}>
          Готово
        </Button>
      </span>
      <PrintArea className="uk-print-area--receipt">
        <CheckReceipt
          store={env.me.store_name}
          title={`${ret ? "Возврат" : "Товарный чек"} № ${check.number ?? ""}`}
          meta={[new Date(check.at).toLocaleString("ru-RU"), `Кассир: ${check.cashier}`, ...(check.seller ? [`Продавец: ${check.seller}`] : []), ...(fiscal.trim() ? [`Фискальный чек: ${fiscal.trim()}`] : [])]}
          lines={check.lines.map((l) => ({
            name: `${l.name} · ${l.size_label ?? "—"}`,
            qty: l.qty,
            price: formatMoney(l.price),
            discount: l.discount > 0 ? formatMoney(l.discount) : undefined,
            amount: formatMoney(l.amount),
          }))}
          totals={[
            [ret ? "К возврату" : "Итого", formatMoney(check.total)],
            ...check.payments.map((p): [string, string] => [p.method === "cash" ? "Наличными" : "Картой", formatMoney(p.amount)]),
            ...(check.change > 0 ? [["Сдача", formatMoney(check.change)] as [string, string]] : []),
          ]}
          footer="Спасибо за покупку!"
        />
      </PrintArea>
    </Dialog>
  );
}

function DiscountDialog({
  rules,
  name,
  onClose,
  onApply,
}: {
  rules: ReturnType<typeof moneyRules>;
  name: string;
  onClose: () => void;
  onApply: (amount: number, by: Confirmation) => void;
}) {
  const [amount, setAmount] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [ask, setAsk] = useState<number | null>(null);
  if (ask !== null)
    return (
      <ConfirmDialog
        title="Ручная скидка"
        text={`${name}: скидка ${formatMoney(ask)}. Подтверждает сотрудник с правом «ручная скидка».`}
        okLabel="Применить"
        danger={false}
        onConfirm={async (by) => onApply(ask, confirmation(by))}
        onClose={onClose}
      />
    );
  return (
    <Dialog title={`Скидка · ${name}`} onClose={onClose}>
      <label htmlFor="pos-disc">Скидка на строку, ₸</label>
      <MoneyInput id="pos-disc" aria-label="Скидка на строку" value={amount} onChange={setAmount} />
      {err && (
        <span className="uk-sp__err" role="alert">
          {err}
        </span>
      )}
      <Button
        variant="primary"
        onClick={() => {
          const v = parseMoneyField(amount, rules);
          if (v === null || v <= 0) return setErr("Введите сумму скидки");
          setAsk(v);
        }}
      >
        Дальше — PIN-код
      </Button>
    </Dialog>
  );
}

function HistoryDialog({ env, onOpen, onClose }: { env: PosEnv; onOpen: (id: string) => void; onClose: () => void }) {
  const [list, setList] = useState<CheckSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api
      .shiftChecks(env.session)
      .then(setList)
      .catch((e: unknown) => setError(errText(env, e, "Не удалось загрузить чеки")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const cols: Column<CheckSummary>[] = [
    { key: "time", title: "Время", render: (c) => hhmm(c.at) },
    { key: "no", title: "Чек", render: (c) => `№ ${c.number ?? ""}` },
    { key: "type", title: "Тип", render: (c) => <StatusPill kind={c.kind === "return" ? "warn" : "ok"}>{c.kind === "return" ? "Возврат" : "Продажа"}</StatusPill> },
    { key: "items", title: "Позиций", align: "right", render: (c) => String(c.items) },
    { key: "sum", title: "Сумма", align: "right", render: (c) => <b>{c.kind === "return" ? `−${formatMoney(c.total)}` : formatMoney(c.total)}</b> },
  ];
  return (
    <Dialog title="История чеков смены" onClose={onClose}>
      {error && <Banner kind="error">{error}</Banner>}
      {!list ? (
        <Skeleton />
      ) : list.length === 0 ? (
        <EmptyState text="Чеков в этой смене ещё нет" />
      ) : (
        <>
          <span>
            {list.length} {plural(list.length, CHECK_FORMS)} — откройте чек, чтобы напечатать копию или оформить возврат
          </span>
          <DataTable caption="Чеки смены" columns={cols} rows={list} rowKey={(c) => c.id} onRowClick={(c) => onOpen(c.id)} rowLabel={(c) => `Чек № ${c.number ?? ""}`} />
        </>
      )}
    </Dialog>
  );
}

function CheckDialog({
  env,
  id,
  onBack,
  onReturn,
  onClose,
}: {
  env: PosEnv;
  id: string;
  onBack: () => void;
  onReturn: (c: CheckView) => void;
  onClose: () => void;
}) {
  const [c, setC] = useState<CheckView | null>(null);
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    void api.posCheck(env.session, id).then(setC);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  const ret = c?.kind === "return";
  const returnable = c && !ret && c.lines.some((l) => l.qty > l.returned_qty);
  return (
    <Dialog title={c ? `Чек № ${c.number ?? ""}` : "Чек"} onClose={onClose}>
      <Button variant="text" onClick={onBack}>
        ‹ История
      </Button>
      {!c ? (
        <Skeleton />
      ) : (
        <>
          <PosRow label={ret ? "Возврат" : "Продажа"} value={new Date(c.at).toLocaleString("ru-RU")} />
          {c.seller && <PosRow label="Продавец" value={c.seller} />}
          <PosRow label="Кассир" value={c.cashier} />
          {c.lines.map((l) => (
            <PosRow
              key={l.id}
              label={`${l.name} · ${l.size_label ?? "—"} × ${l.qty}${l.returned_qty ? ` (возвращено ${l.returned_qty})` : ""}`}
              value={formatMoney(l.amount)}
            />
          ))}
          {c.payments.map((p) => (
            <PosRow key={p.method} label={p.method === "cash" ? "Наличными" : "Картой"} value={formatMoney(p.amount)} />
          ))}
          <PosTotal label="Итого" value={(ret ? "−" : "") + formatMoney(c.total)} />
          {c.fiscal_number && <span>Фискальный чек: {c.fiscal_number}</span>}
          <span className="uk-rmk__sizes">
            <Button
              variant="secondary"
              disabled={printing}
              onClick={() => {
                setPrinting(true);
                void printPage(() => setPrinting(false), { widthMm: 80, heightMm: 200, marginsMm: [0, 0, 0, 0] }).catch(() => setPrinting(false));
              }}
            >
              Печать копии
            </Button>
            {returnable && env.me.permissions.includes("pos.return") && (
              <Button variant="primary" onClick={() => onReturn(c)}>
                Оформить возврат
              </Button>
            )}
          </span>
          <PrintArea className="uk-print-area--receipt">
            <CheckReceipt
              store={env.me.store_name}
              title={`${ret ? "Возврат" : "Товарный чек"} № ${c.number ?? ""} · копия`}
              meta={[new Date(c.at).toLocaleString("ru-RU"), `Кассир: ${c.cashier}`]}
              lines={c.lines.map((l) => ({ name: `${l.name} · ${l.size_label ?? "—"}`, qty: l.qty, price: formatMoney(l.price), amount: formatMoney(l.amount) }))}
              totals={[["Итого", formatMoney(c.total)]]}
            />
          </PrintArea>
        </>
      )}
    </Dialog>
  );
}

/** Возврат по чеку: строки и количество (не больше проданного минус возвращённого), причина, PIN. */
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
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries(check.lines.map((l) => [l.id, l.qty - l.returned_qty])));
  const [reason, setReason] = useState("");
  const [text, setText] = useState("");
  const [ask, setAsk] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const id = useMemo(() => crypto.randomUUID(), []);
  const other = reasons.find((r) => r.id === reason)?.name === "другое";
  if (ask)
    return (
      <ConfirmDialog
        title={`Возврат по чеку № ${check.number ?? ""}`}
        text="Деньги вернутся тем же способом оплаты, товар — на склад."
        okLabel="Вернуть"
        onConfirm={async (by) => {
          const c = await api.returnCheck(env.session, {
            id,
            original_check_id: check.id,
            lines: check.lines.filter((l) => (qty[l.id] ?? 0) > 0).map((l) => ({ line_id: l.id, qty: qty[l.id] ?? 0 })),
            reason_id: reason,
            reason_text: other ? text : null,
            confirmation: confirmation(by),
            fiscal_number: null,
          });
          await onDone(c);
        }}
        onClose={() => setAsk(false)}
      />
    );
  return (
    <Dialog title={`Возврат по чеку № ${check.number ?? ""}`} onClose={onClose}>
      {check.lines.map((l) => (
        <PosRow
          key={l.id}
          label={`${l.name} · ${l.size_label ?? "—"} (можно вернуть ${l.qty - l.returned_qty})`}
          value={
            <QtyStepper
              label={`Вернуть: ${l.name}, размер ${l.size_label ?? "—"}`}
              value={qty[l.id] ?? 0}
              rules={{ decimals: 0, min: 0, max: l.qty - l.returned_qty }}
              onChange={(v) => setQty((q) => ({ ...q, [l.id]: v }))}
            />
          }
        />
      ))}
      <PickList label="Причина возврата" value={reason} placeholder="выберите" options={reasons.map((r): [string, string] => [r.id, r.name.charAt(0).toUpperCase() + r.name.slice(1)])} onChange={setReason} />
      {other && <input aria-label="Своя причина" className="uk-fp__input" maxLength={200} value={text} onChange={(e) => setText(e.target.value)} />}
      {err && (
        <span className="uk-sp__err" role="alert">
          {err}
        </span>
      )}
      <Button
        variant="primary"
        size="lg"
        onClick={() => {
          if (!Object.values(qty).some((v) => v > 0)) return setErr("Выберите, что возвращают");
          if (!reason) return setErr("Выберите причину возврата");
          if (other && !text.trim()) return setErr("Напишите причину своими словами");
          setAsk(true);
        }}
      >
        Вернуть
      </Button>
    </Dialog>
  );
}

function CashDialog({
  env,
  rules,
  reasons,
  onClose,
  onDone,
}: {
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
  const [err, setErr] = useState<string | null>(null);
  const id = useMemo(() => crypto.randomUUID(), []);
  const list = reasons.filter((r) => r.operation === (kind === "in" ? "cash_in" : "cash_out"));
  const v = parseMoneyField(amount, rules);
  if (ask && v !== null)
    return (
      <ConfirmDialog
        title={kind === "in" ? `Внесение ${formatMoney(v)}` : `Изъятие ${formatMoney(v)}`}
        okLabel="Провести"
        danger={false}
        onConfirm={async (by) => {
          const p = await api.cashOp(env.session, { id, kind, amount: v, reason_id: reason, comment: comment.trim() || null, confirmation: confirmation(by) });
          onDone(p, kind === "in" ? `Внесено ${formatMoney(v)}` : `Изъято ${formatMoney(v)}`);
        }}
        onClose={() => setAsk(false)}
      />
    );
  return (
    <Dialog title="Внесение / изъятие" onClose={onClose}>
      <Segmented
        label="Операция"
        value={kind}
        onChange={(k) => {
          setKind(k);
          setReason("");
        }}
        options={[
          ["in", "Внесение — положить в кассу"],
          ["out", "Изъятие — забрать из кассы"],
        ] as const}
      />
      <label htmlFor="pos-amount">Сумма</label>
      <MoneyInput id="pos-amount" aria-label="Сумма" value={amount} onChange={setAmount} />
      <PickList label="Причина" value={reason} placeholder="выберите" options={list.map((r): [string, string] => [r.id, r.name.charAt(0).toUpperCase() + r.name.slice(1)])} onChange={setReason} />
      <label htmlFor="pos-note">Примечание</label>
      <input id="pos-note" className="uk-fp__input" maxLength={300} value={comment} onChange={(e) => setComment(e.target.value)} />
      {err && (
        <span className="uk-sp__err" role="alert">
          {err}
        </span>
      )}
      <Button
        variant="primary"
        onClick={() => {
          if (v === null || v <= 0) return setErr("Введите сумму");
          if (!reason) return setErr("Выберите причину");
          setAsk(true);
        }}
      >
        Провести
      </Button>
    </Dialog>
  );
}

/** Закрытие смены: продажи, должно быть в кассе, посчитано, расхождение с причиной, размен на завтра, Z-отчёт. */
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
  const [err, setErr] = useState<string | null>(null);
  const [askHeld, setAskHeld] = useState(false);
  const [done, setDone] = useState<ShiftReport | null>(null);
  useEffect(() => {
    void api.shiftReport(env.session).then(setRep).catch((e: unknown) => setErr(errText(env, e, "Не удалось загрузить итоги смены")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const close = async (dropHeld: boolean) => {
    const c = parseMoneyField(counted, rules);
    const n = next.trim() ? parseMoneyField(next, rules) : 0;
    const z = zSum.trim() ? parseMoneyField(zSum, rules) : null;
    if (c === null) return setErr("Посчитайте наличные в кассе");
    if (n === null) return setErr("Размен на завтра — сумма");
    try {
      const r = await api.closeShift(env.session, {
        cash_counted: c,
        cash_next: n,
        diff_reason_id: reason || null,
        diff_comment: null,
        z_sum: z,
        z_number: zNo.trim() || null,
        drop_held: dropHeld,
      });
      setDone(r);
    } catch (e) {
      setErr(errText(env, e, "Не удалось закрыть смену"));
    }
  };
  if (done)
    return (
      <Dialog title={`Смена № ${done.shift.number} закрыта`} onClose={onClosed}>
        <PosRow label="Выручка программы" value={formatMoney(done.revenue)} strong />
        {done.z_diff !== null && done.z_diff !== 0 && <Banner kind="warn">Z-отчёт внешней кассы расходится с продажами программы на {formatMoney(done.z_diff)}</Banner>}
        <PosRow label="Расхождение наличных" value={formatMoney(done.cash_diff ?? 0)} />
        <Button variant="primary" onClick={onClosed}>
          Готово
        </Button>
      </Dialog>
    );
  if (askHeld && rep)
    return (
      <ConfirmDialog
        title={`Отложенных чеков: ${rep.held}`}
        text="Отложенные чеки удалятся. Закрыть смену?"
        okLabel="Удалить и закрыть"
        pin={false}
        onConfirm={async () => close(true)}
        onClose={() => setAskHeld(false)}
      />
    );
  return (
    <Dialog title="Закрытие смены" onClose={onClose}>
      {!rep ? (
        <Skeleton />
      ) : (
        <>
          <PosRow label="Продажи" value={`${rep.shift.sales_count} ${plural(rep.shift.sales_count, CHECK_FORMS)} · ${formatMoney(rep.shift.sales_total)}`} strong />
          <PosRow label="картой" value={formatMoney(rep.sales_card)} />
          <PosRow label="наличными" value={formatMoney(rep.sales_cash)} />
          <PosRow label="возвраты" value={formatMoney(rep.shift.returns_total)} />
          <PosRow label="внесено / изъято" value={`${formatMoney(rep.cash_in)} / ${formatMoney(rep.cash_out)}`} />
          <PosTotal label="Должно быть в кассе" value={formatMoney(rep.cash_expected)} />
          <label htmlFor="pos-counted">Посчитайте наличные в кассе</label>
          <MoneyInput id="pos-counted" aria-label="Посчитано наличных" value={counted} onChange={setCounted} />
          <PickList
            label="Причина расхождения (если не сходится)"
            value={reason}
            placeholder="не нужна"
            options={[["", "не нужна"], ...reasons.filter((r) => r.operation === "cash_diff").map((r): [string, string] => [r.id, r.name.charAt(0).toUpperCase() + r.name.slice(1)])]}
            onChange={setReason}
          />
          <label htmlFor="pos-next">Оставить на размен на завтра</label>
          <MoneyInput id="pos-next" aria-label="Размен на завтра" value={next} onChange={setNext} />
          <label htmlFor="pos-z">Z-отчёт внешней кассы: сумма</label>
          <MoneyInput id="pos-z" aria-label="Z-отчёт: сумма" value={zSum} onChange={setZSum} />
          <label htmlFor="pos-zno">Z-отчёт: номер</label>
          <input id="pos-zno" className="uk-fp__input" maxLength={40} value={zNo} onChange={(e) => setZNo(e.target.value)} />
          {err && (
            <span className="uk-sp__err" role="alert">
              {err}
            </span>
          )}
          <Button variant="danger" size="lg" onClick={() => (rep.held > 0 ? setAskHeld(true) : void close(false))}>
            Закрыть смену
          </Button>
        </>
      )}
    </Dialog>
  );
}

/** Кто на смене: «+ Добавить» бейджем или PIN, «Окончание работы». */
function CrewDialog({ env, pos, setPos, onClose }: { env: PosEnv; pos: PosState; setPos: (p: PosState) => void; onClose: () => void }) {
  const [ask, setAsk] = useState(false);
  if (ask)
    return (
      <ConfirmDialog
        title="Начало работы"
        text="Сотрудник сканирует свой бейдж или вводит PIN-код — начало работы попадёт в табель."
        okLabel="Зарегистрировать"
        danger={false}
        onConfirm={async (by) => {
          setPos(await api.addStaff(env.session, confirmation(by)));
          setAsk(false);
        }}
        onClose={() => setAsk(false)}
      />
    );
  return (
    <Dialog title="Кто на смене" onClose={onClose}>
      {pos.staff.map((s) => (
        <PosCard key={s.user_id}>
          <PosRow label={<b>{s.name}</b>} value={`начало работы ${hhmm(s.started_at)}`} />
          <Button variant="secondary" onClick={() => void api.endStaff(env.session, s.user_id).then(setPos)}>
            Окончание работы
          </Button>
        </PosCard>
      ))}
      <span>Начало и окончание работы сразу попадают в табель. При закрытии смены окончание работы регистрируется автоматически у всех, кто на смене.</span>
      <Button variant="primary" onClick={() => setAsk(true)}>
        + Добавить: бейдж или PIN
      </Button>
    </Dialog>
  );
}
