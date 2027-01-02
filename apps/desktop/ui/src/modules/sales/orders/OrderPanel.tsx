import { useEffect, useRef, useState } from "react";
import { ActionRow,
  Checkbox,
  CountedInput,
  FormPanel,
  Icon,
  IconButton,
  PHONE_PLACEHOLDER,
  PanelRow,
  PanelSection,
  PickList,
  ProductSummary,
  SizeTable,
  PillRow,
  ProductResult,
  ProductSearch,
  QtyStepper,
  formatMoney,
  formatPhone,
  FormTabs,
  phoneError,
  phoneText,
  scrollToFirstError,
  usePhone,
  useScanner,
  type MoreItem,
} from "@retail/ui-kit";
import { api, RequestError, type OrderQuote, type OrderView, type ProductRow, type StockProduct, type StockSku } from "../../../api/client";
import { noBarcodeText } from "../../../app/scan";
import { exactGoods, goodsArticles } from "../../stock/goods";
import { tr } from "../../../i18n";
import { countPairs } from "../../stock/docSteps";
import { GoodsPick, pickTools, stockOf, useGoods } from "../../stock/GoodsPick";
import { freeOf } from "../../stock/kinds";
import { CHANNELS, DELIVERIES, orderNo } from "./model";

interface Line {
  sku_id: string;
  name: string;
  article: string;
  size: string | null;
  qty: number;
}

/**
 * «Новый заказ» и «Изменить заказ» (ТЗ §9.3; ADR-0072). Цены, скидки акций и свободный остаток считает сервер; товар
 * откладывается, как только заказ сохранён.
 */
export function OrderPanel({ session, view, onLock, onSaved, onClose }: { session: string; view: OrderView | null; onLock: (reason: string | null) => void; onSaved: (v: OrderView) => void; onClose: () => void }) {
  const o = view?.order;
  // Номер заказа создаёт компьютер: повторное нажатие после обрыва связи второго заказа не заведёт.
  const [id] = useState(() => o?.id ?? crypto.randomUUID());
  const [initial] = useState(() => ({
    channel: o?.channel ?? "phone",
    name: o?.contact_name ?? "",
    phone: o?.contact_phone ? formatPhone(o.contact_phone) : "",
    delivery: o?.delivery ?? "pickup",
    address: view?.address ?? "",
    comment: o?.comment ?? "",
    paid: o?.paid ?? false,
    lines: (view?.lines ?? []).map((l): Line => ({ sku_id: l.sku_id, name: l.name, article: l.article, size: l.size, qty: l.qty })),
  }));
  const [f, setF] = useState(initial);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [quote, setQuote] = useState<OrderQuote | null>(null);
  const [tab, setTab] = useState<"goods" | "data">("goods");
  const [adding, setAdding] = useState(!view);
  const [find, setFind] = useState(false);
  const [sized, setSized] = useState<{ product: StockProduct; qty: Record<string, number> } | null>(null);
  const lock = useRef(onLock);
  lock.current = onLock;
  const fail = (e: unknown, fallback: string) => {
    if (e instanceof RequestError && e.status === 401) return lock.current(null);
    setError(e instanceof Error ? e.message : fallback);
  };
  const set = (p: Partial<typeof f>) => {
    setF((x) => ({ ...x, ...p }));
    setErrs((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !(k in p))));
  };
  const setLines = (change: (lines: Line[]) => Line[]) => {
    setF((x) => ({ ...x, lines: change(x.lines) }));
    setErrs((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== "lines")));
    setError(null);
  };
  const add = (p: Pick<StockProduct, "name" | "article">, s: Pick<StockSku, "sku_id" | "size_label">) =>
    setLines((lines) =>
      lines.some((l) => l.sku_id === s.sku_id)
        ? lines.map((l) => (l.sku_id === s.sku_id ? { ...l, qty: l.qty + 1 } : l))
        : [...lines, { sku_id: s.sku_id, name: p.name, article: p.article, size: s.size_label, qty: 1 }],
    );
  // Ответ на скан для камеры телефона: какой товар и сколько его в заказе.
  const [scanned, setScanned] = useState<string | null>(null);
  const scan = async (code: string) => {
    try {
      const b = await api.barcode(session, code);
      const p = (await api.searchProducts(session, code)).find((x) => x.skus.some((s) => s.sku_id === b.sku_id));
      const s = p?.skus.find((x) => x.sku_id === b.sku_id);
      if (p && s) {
        add(p, s);
        setAdding(false);
        setSized(null);
        setScanned(s.sku_id);
      } else setError(tr("common.nothing_in_stock"));
    } catch (e) {
      if (e instanceof RequestError && e.status === 404) return setError(noBarcodeText(code, tr("common.barcode_not_found_search", { q: code })));
      fail(e, tr("orders.goods_failed"));
    }
  };
  const last = f.lines.find((l) => l.sku_id === scanned);
  useScanner((code) => void scan(code), true, undefined, 3, error ?? (last ? `${[last.name, last.size].filter(Boolean).join(", ")} × ${last.qty}` : null));

  const body = JSON.stringify(f.lines.map((l) => ({ sku_id: l.sku_id, qty: l.qty })));
  useEffect(() => {
    if (body === "[]") return setQuote(null);
    let live = true;
    const t = window.setTimeout(() => {
      api
        .quoteOrder(session, { order_id: o?.id ?? null, lines: JSON.parse(body) as { sku_id: string; qty: number }[] })
        .then((q) => live && setQuote(q))
        .catch((e: unknown) => live && fail(e, tr("orders.quote_failed")));
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [body, session, o?.id]);

  const changed = body !== JSON.stringify(initial.lines.map((l) => ({ sku_id: l.sku_id, qty: l.qty })));
  const save = async () => {
    setError(null);
    const bad: Record<string, string | null> = {
      name: f.name.trim() ? null : tr("orders.enter_name"),
      phone: f.phone.trim() ? phoneError(f.phone) : tr("customers.enter_phone"),
      address: f.delivery === "pickup" || f.address.trim() ? null : tr("orders.enter_address"),
      lines: f.lines.length ? null : tr("orders.add_goods"),
    };
    const e = Object.fromEntries(Object.entries(bad).filter((x): x is [string, string] => x[1] !== null));
    setErrs(e);
    if (Object.keys(e).length > 0) return scrollToFirstError();
    setBusy(true);
    const input = {
      id,
      channel: f.channel,
      contact_name: f.name.trim(),
      contact_phone: f.phone === initial.phone && o?.contact_phone ? o.contact_phone : phoneText(f.phone),
      delivery: f.delivery,
      address: f.delivery === "pickup" ? null : f.address.trim(),
      comment: f.comment.trim() || null,
      paid: f.paid,
      lines: f.lines.map((l) => ({ sku_id: l.sku_id, qty: l.qty })),
      version: view?.version ?? null,
    };
    try {
      onSaved(view ? await api.updateOrder(session, id, input) : await api.createOrder(session, input));
    } catch (x) {
      fail(x, tr("common.save_failed"));
      setBusy(false);
    }
  };

  // Телефон (ADR-0149): сначала товары — выбор, размеры, — потом покупатель и «Создать».
  const phone = usePhone();
  const picking = phone !== null && adding && !sized;
  const list = useGoods(session, phone !== null);
  const freeFor = (x: StockSku) => Math.max(0, freeOf(x) + (initial.lines.find((l) => l.sku_id === x.sku_id)?.qty ?? 0));
  const take = async (g: ProductRow) => {
    setError(null);
    try {
      const product = await stockOf(session, g);
      if (!product) return setError(tr("common.nothing_in_stock"));
      if (!product.skus.some((x) => freeFor(x) > 0)) return setError(tr("orders.nothing_free"));
      setSized({ product, qty: Object.fromEntries(f.lines.map((l) => [l.sku_id, l.qty])) });
    } catch (e) {
      fail(e, tr("orders.goods_failed"));
    }
  };
  const putSizes = () => {
    if (!sized) return;
    const own = new Set(sized.product.skus.map((x) => x.sku_id));
    const next = sized.product.skus.filter((x) => (sized.qty[x.sku_id] ?? 0) > 0).map((x): Line => ({ sku_id: x.sku_id, name: sized.product.name, article: sized.product.article, size: x.size_label, qty: sized.qty[x.sku_id] ?? 0 }));
    if (next.length === 0) return setError(tr("writeoff.qty_one_size"));
    setLines((ls) => [...ls.filter((l) => !own.has(l.sku_id)), ...next]);
    setSized(null);
    setAdding(false);
  };
  const leaveStep = () => {
    setError(null);
    if (sized) return setSized(null);
    setAdding(false);
  };
  const openList = () => {
    setFind(false);
    setAdding(true);
  };
  const tools: MoreItem[] = pickTools(phone, picking && find, (on) => {
    setFind(on);
    setAdding(true);
  });
  const nameField = (
      <PanelRow label={tr("staff.first_name")} wide required error={errs.name}>
        {(x) => <CountedInput id={x} value={f.name} maxLength={60} onChange={(v) => set({ name: v })} />}
      </PanelRow>
  );
  const phoneField = (
      <PanelRow label={tr("suppliers.phone")} wide required error={errs.phone} hint={tr("orders.phone_hint")} check={() => (f.phone.trim() ? phoneError(f.phone) : null)}>
        {(x) => <input id={x} inputMode="tel" placeholder={PHONE_PLACEHOLDER} value={f.phone} onChange={(e) => set({ phone: phoneText(e.target.value) })} />}
      </PanelRow>
  );
  const linesList = (
    <>
      {errs.lines && (
        <p className="uk-sp__err uk-sp__err--block" role="alert" data-field-error="">
          {errs.lines}
        </p>
      )}
      {f.lines.length > 0 && (
        <ul className="uk-ord-lines" aria-label={tr("orders.goods_in_order")}>
          {f.lines.map((l) => {
            const q = quote?.lines.find((x) => x.sku_id === l.sku_id);
            const name = tr("common.line_size", { l: l.name, sizeLabel: l.size ?? "—" });
            return (
              <li key={l.sku_id}>
                <span className="uk-nt-cell">
                  <b>{[l.name, l.size].filter(Boolean).join(", ")}</b>
                  <small>{[tr("common.article_short", { article: l.article }), q && formatMoney(q.price), q?.discount ? `${q.promo_name ?? tr("kit.discount")}: −${formatMoney(q.discount)}` : ""].filter(Boolean).join(" · ")}</small>
                  {q && q.free < l.qty && (
                    <small className="uk-ord-short" role="alert">
                      {tr("orders.free_only", { count: q.free })}
                    </small>
                  )}
                </span>
                <QtyStepper label={name} value={l.qty} rules={{ decimals: 0, min: 1, max: 999 }} onChange={(qty) => setLines((ls) => ls.map((x) => (x.sku_id === l.sku_id ? { ...x, qty } : x)))} />
                <span className="uk-ord-sum">{q ? formatMoney(q.amount) : "…"}</span>
                <IconButton label={tr("orders.remove_line", { name })} onClick={() => setLines((ls) => ls.filter((x) => x.sku_id !== l.sku_id))}>
                  <Icon name="close" size={16} strokeWidth={2} />
                </IconButton>
              </li>
            );
          })}
        </ul>
      )}
      {view && changed && <p className="uk-card-flds__note">{tr("orders.reprice_note")}</p>}
    </>
  );
  const createStep = { label: view ? tr("kit.save") : tr("orders.create"), disabled: busy, onClick: () => void save() };

  return (
    <FormPanel
      place="page"
      title={picking ? tr("stock.pick_product") : sized ? tr("common.add_product") : view ? tr("orders.edit") : tr("orders.new")}
      subtitle={view ? tr("orders.order_no", { no: orderNo(view.order.number) }) : undefined}
      onClose={onClose}
      dirty={JSON.stringify(f) !== JSON.stringify(initial)}
      total={quote && f.lines.length ? formatMoney(quote.total) : undefined}
      onCancel={picking || sized ? leaveStep : undefined}
      dockStart={picking || (phone && !sized && tab === "goods") ? [...tools, ...(picking ? [] : [{ icon: "plusBold" as const, label: tr("common.add_product"), onClick: openList }])] : undefined}
      primary={
        picking
          ? undefined
          : sized
            ? { label: tr("kit.add_parts"), onClick: putSizes }
            : phone && tab === "goods"
              ? { label: tr("orders.data"), next: true, disabled: f.lines.length === 0, tip: tr("orders.add_goods"), onClick: () => setTab("data") }
              : createStep
      }
      error={error}
    >
      {phone && !picking && !sized && (
        <FormTabs
          label={tr("stock.form_parts")}
          value={tab}
          items={[
            ["goods", tr("common.goods"), f.lines.length],
            ["data", tr("orders.data")],
          ]}
          onChange={setTab}
        />
      )}
      {picking && <GoodsPick list={list} find={find} onPick={(g) => void take(g)} />}
      {sized && (
        <>
          <ProductSummary name={sized.product.name} meta={[goodsArticles(sized.product), formatMoney(sized.product.sale_price)].join(" · ")} />
          <PanelSection title={tr("kit.sizes_and_qty")}>
            <SizeTable
              rows={sized.product.skus
                .map((x) => ({ x, max: freeFor(x) }))
                .filter(({ x, max }) => max > 0 || (sized.qty[x.sku_id] ?? 0) > 0)
                .map(({ x, max }) => ({ key: x.sku_id, size: x.size_label ?? "—", stock: countPairs(max), barcode: null, qty: sized.qty[x.sku_id] ?? 0, max, onQty: (v) => setSized({ ...sized, qty: { ...sized.qty, [x.sku_id]: v } }) }))}
              qtyHead={tr("orders.in_order")}
              showBarcode={false}
            />
          </PanelSection>
        </>
      )}
      {phone && !picking && !sized && tab === "goods" && (
        <>
          {linesList}
          <ActionRow icon="plusBold" big={!f.lines.length} onClick={openList}>
            {tr("common.add_product")}
          </ActionRow>
        </>
      )}
      {!phone && (
        <PanelSection title={tr("common.goods")}>
          <ProductSearch
            label={tr("common.find_product")}
            placeholder={tr("common.search_placeholder")}
            search={(q) => api.searchProducts(session, q)}
            exact={exactGoods}
            keyOf={(p) => p.product_id}
            onPick={(p) => {
              // Размер один — добавляем сразу, иначе выбирают таблеткой размера.
              const free = p.skus.filter((s) => freeOf(s) > 0);
              if (free.length === 1) return add(p, free[0]);
              setError(tr(free.length ? "orders.choose_size" : "orders.nothing_free"));
              return false;
            }}
            onCode={(code) => void scan(code)}
            empty={tr("common.nothing_in_stock")}
            renderRow={(p) => {
              const free = p.skus.reduce((n, s) => n + freeOf(s), 0);
              return (
                <ProductResult
                  name={p.name}
                  meta={[goodsArticles(p), formatMoney(p.sale_price), tr("orders.free", { count: free })].join(" · ")}
                  sizes={p.skus
                    .filter((s) => freeOf(s) > 0)
                    .map((s) => ({ key: s.sku_id, label: s.size_label ?? "—", ariaLabel: tr("common.line_size", { l: p.name, sizeLabel: s.size_label ?? "—" }), onClick: () => add(p, s) }))}
                />
              );
            }}
          />
          {linesList}
        </PanelSection>
      )}
      {(!phone || (!picking && !sized && tab === "data")) && (
        <PanelSection title={tr("sales.customer")}>
          {phone ? phoneField : nameField}
          {phone ? nameField : phoneField}
          <PanelRow label={tr("sales.channel")} wide>
            {(x) => <PickList id={x} label={tr("sales.channel")} value={f.channel} options={CHANNELS} onChange={(channel) => set({ channel })} />}
          </PanelRow>
          <PanelRow label={tr("orders.delivery")} wide>
            {() => <PillRow label={tr("orders.delivery")} value={f.delivery} options={DELIVERIES} onChange={(delivery) => set({ delivery })} />}
          </PanelRow>
          {f.delivery !== "pickup" && (
            <PanelRow label={tr("orders.address")} wide required error={errs.address} hint={tr("orders.delivery_hint")}>
              {(x) => <CountedInput id={x} value={f.address} maxLength={300} onChange={(address) => set({ address })} />}
            </PanelRow>
          )}
          <PanelRow label={tr("common.comment")} wide>
            {(x) => <textarea id={x} rows={2} maxLength={300} value={f.comment} onChange={(e) => set({ comment: e.target.value })} />}
          </PanelRow>
          <label className="uk-set-chk">
            <Checkbox label={tr("orders.paid_before")} checked={f.paid} onChange={() => set({ paid: !f.paid })} />
            {tr(phone ? "orders.paid_short" : "orders.paid_before")}
          </label>
          <p className="uk-card-flds__note">{tr("orders.paid_hint")}</p>
        </PanelSection>
      )}
    </FormPanel>
  );
}
