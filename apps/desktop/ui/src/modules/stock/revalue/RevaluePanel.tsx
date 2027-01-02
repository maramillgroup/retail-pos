import { useEffect, useMemo, useRef, useState } from "react";
import {
  currencySign,
  ColumnsMenu,
  DisclosureRow,
  PanelRow,
  PanelSection,
  PhotoPicker,
  PhotoViewer,
  ProductSummary,
  FormPanel,
  SizeTable,
  ConfirmDialog,
  formatMoney,
  moneyRules,
  numberError,
  numberField,
  parseMoneyField,
  useNumbers,
  formatCount,
  plural,
  scrollToFirstError,
  type SizeRow,
  ProductResult,
  ProductSearch,
  MoneyInput,
  PercentInput,
  Pill,
  usePhone,
} from "@retail/ui-kit";
import { api, type ProductCard, type ProductRow, type ReasonView, type StockProduct } from "../../../api/client";
import { noBarcodeText } from "../../../app/scan";
import { prefs } from "../../../app/prefs";
import { GENDERS, SEASONS, reasonTitle } from "../kinds";
import { compress, usePhotos } from "../receipt/photos";
import { GoodsPick, LeavePicked, pickTools, stockOf, useGoods } from "../GoodsPick";
import { GroupPrice } from "./GroupPrice";
import { exactGoods, goodsArticles } from "../goods";
import { tr, trForms } from "../../../i18n";
import { DEFECT_WORD, REVALUE_ORDER } from "../../../i18n/data";

/**
 * Панели черновика переоценки (макет RevalueDoc 02-add, 05-row-panel; ТЗ 9.4; ADR-0021, ADR-0022):
 * «Добавить товар» — поиск по складу и размеры кнопками (или скан), «Изменить товар» — товар целиком: все размеры
 * с остатком (количество = остаток, без «−/+»), новая цена суммой или процентом (пересчёт — на сервере),
 * «закупочная» и предупреждение «Ниже закупочной», причина, фото дефекта, комментарий.
 */

const FORMS: [string, string, string] = trForms("common.pair_forms");
const SIZE_COLS = ["size", "stock", "barcode", "ntin", "qty"];

/** Товар в переоценке: цена, причина, комментарий и фото — общие для всех его размеров (ADR-0022 п. 2). */
export interface RevalueGroup {
  product_id: string;
  name: string;
  article: string;
  sale_price: number;
  new_price: number;
  reason_id: string;
  comment: string | null;
  photo_file_ids: string[];
  /** Размеры с остатком: sku → количество (остаток). */
  qty: Record<string, number>;
}

/** Причины переоценки: порядок ТЗ, свои причины магазина — после. */
export function revalueReasons(reasons: ReasonView[]): ReasonView[] {
  const rank = (n: string) => (REVALUE_ORDER.indexOf(n) >= 0 ? REVALUE_ORDER.indexOf(n) : 50);
  return reasons.filter((r) => r.operation === "revalue").sort((a, b) => rank(a.name) - rank(b.name));
}

export type RevaluePanelMode =
  | { kind: "add"; scan?: { product: StockProduct }; find?: boolean }
  | { kind: "edit"; group: RevalueGroup }
  /** Проведённая переоценка — только просмотр (макет RevalueDone 04-row-panel). */
  | { kind: "view"; group: RevalueGroup };

/** Процент изменения для метки и поля: −2000 → «−20», 1250 → «+12,5»; знаков после запятой — по настройке магазина. */
export function bpText(bp: number, decimals = 2): string {
  const n = numberField(Math.abs(bp) / 100, decimals);
  return bp < 0 ? `−${n}` : bp > 0 ? `+${n}` : "0";
}

/** Сумма в поле цены: «28 000» (без «₸»). */
function priceField(tiyn: number): string {
  return numberField(tiyn / 100);
}

/** Ввод процента: «−20», «-20 %», «12,5» → сотые доли процента; не число — null. */
export function parseBp(text: string): number | null {
  const t = text.replace(/[\s%]/g, "").replace("−", "-").replace(",", ".");
  if (!/^[+-]?\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

export function RevaluePanel({
  session,
  reasons,
  mode,
  scanned,
  seeCost,
  inDoc,
  onSave,
  onSaveMany,
  onRemove,
  onClose,
}: {
  session: string;
  reasons: ReasonView[];
  mode: RevaluePanelMode;
  /** Скан, пока панель открыта. */
  scanned?: { code: string; seq: number } | null;
  /** Право «видеть себестоимость» — «закупочная» и предупреждение. */
  seeCost: boolean;
  /** Товары, которые уже в документе. */
  inDoc: string[];
  onSave: (old: RevalueGroup | null, next: RevalueGroup) => void;
  onSaveMany: (groups: RevalueGroup[]) => void;
  onRemove: (g: RevalueGroup) => void;
  onClose: () => void;
}) {
  const edit = mode.kind === "edit" || mode.kind === "view" ? mode.group : null;
  const view = mode.kind === "view";
  const phone = usePhone();
  const [viewer, setViewer] = useState<number | null>(null);
  const [product, setProduct] = useState<StockProduct | null>(mode.kind === "add" ? (mode.scan?.product ?? null) : null);
  const [card, setCard] = useState<ProductCard | null>(null);
  const [price, setPrice] = useState(edit ? priceField(edit.new_price) : "");
  const [pct, setPct] = useState("");
  /** Какое поле вводит продавец — второе пересчитывает сервер. */
  const [typing, setTyping] = useState<"price" | "pct" | null>(edit ? "price" : null);
  const [reason, setReason] = useState(edit?.reason_id ?? "");
  const [reasonErr, setReasonErr] = useState<string | null>(null);
  const [comment, setComment] = useState(edit?.comment ?? "");
  const [photoIds, setPhotoIds] = useState<string[]>(edit?.photo_file_ids ?? []);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const SIZES = phone ? "revalue.sizes.phone" : "revalue.sizes";
  const HIDDEN = phone ? ["barcode", "ntin"] : ["ntin"];
  const [sizeView, setSizeView] = useState(() => prefs.listView(SIZES) ?? { order: SIZE_COLS, hidden: HIDDEN, perPage: 50 });
  const photos = usePhotos(session, photoIds);
  const [cardPhoto] = usePhotos(session, card?.photo_ids.slice(0, 1) ?? []);

  const choices = useMemo(() => revalueReasons(reasons), [reasons]);
  const defect = choices.find((r) => r.id === reason)?.name.toLowerCase().includes(DEFECT_WORD) ?? false;

  // Товар: остатки по размерам и «закупочная» — из поиска по складу, карточка — для сводки и характеристик.
  const productId = edit?.product_id ?? product?.product_id ?? null;
  useEffect(() => {
    if (!productId) return;
    let live = true;
    void (async () => {
      try {
        const c = await api.product(session, productId);
        if (!live) return;
        setCard(c);
        if (!product || product.product_id !== productId) {
          const found = (await api.searchProducts(session, c.article)).find((x) => x.product_id === productId);
          // Остатка уже нет — размеры из карточки с 0 (строка остаётся, ADR-0022 п. 2).
          const p: StockProduct = found ?? {
            product_id: c.id,
            name: c.name,
            article: c.article,
            factory_article: c.factory_article,
            category: c.category,
            product_type: c.product_type,
            material: c.material,
            brand: c.brand,
            sale_price: c.sale_price,
            unit_code: c.unit_code,
            location_code: c.location_code,
            avg_cost: null,
            last_cost: null,
            skus: c.skus.map((k) => ({
              sku_id: k.id,
              size_value_id: k.size_value_id,
              size_label: k.size_label,
              barcode: k.barcodes.find((b) => b.is_primary)?.code ?? k.barcodes[0]?.code ?? null,
              qty: 0,
              reserved: 0,
            })),
          };
          if (live) setProduct(p);
        }
      } catch {
        if (live) setError(tr("common.product_load_failed_reopen"));
      }
    })();
    return () => {
      live = false;
    };
    // Загрузка — при выборе товара.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, productId]);


  const oldPrice = edit?.sale_price ?? product?.sale_price ?? 0;
  const numbers = useNumbers();
  const mr = moneyRules(numbers);
  const percentDecimals = numbers.percent_decimals;
  const newPrice = parseMoneyField(price, mr);

  // Сумма ↔ процент: второе поле пересчитывает сервер, сумма — до целых тенге (ADR-0022 п. 3).
  const input = typing === "pct" ? pct : price;
  const ready = Boolean(product || edit);
  // Цена 0 и снижение на 100 % и больше — нельзя; второе поле не держит прежнее значение (замечание 5 к b1.2).
  const [priceErr, setPriceErr] = useState<string | null>(null);
  const [askBig, setAskBig] = useState<number | null>(null);
  const bigChecked = useRef(false);
  useEffect(() => {
    if (!ready) return;
    setPriceErr(null);
    if (typing === "price" && newPrice === null) return setPct("");
    if (typing === "price" && newPrice === 0) {
      setPct("");
      return setPriceErr(tr("revalue.price_positive"));
    }
    const bp = typing === "pct" ? parseBp(pct) : null;
    if (typing === "pct" && bp === null) return setPrice("");
    if (typing === "pct" && bp !== null && bp <= -10_000) {
      setPrice("");
      return setPriceErr(tr("revalue.decrease_max"));
    }
    if (typing === null) return;
    let live = true;
    const t = window.setTimeout(() => {
      void api
        .revaluePrice(session, typing === "pct" ? { sale_price: oldPrice, new_price: null, change_bp: bp } : { sale_price: oldPrice, new_price: newPrice, change_bp: null })
        .then((r) => {
          if (!live) return;
          setError(null);
          if (typing === "pct") setPrice(priceField(r.new_price));
          else setPct(r.change_bp === null ? "" : bpText(r.change_bp, percentDecimals));
        })
        .catch((e) => {
          if (!live) return;
          if (typing === "pct") setPrice("");
          else setPct("");
          setPriceErr(e instanceof Error ? e.message : tr("revalue.recalc_failed"));
        });
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // Пересчёт — на ввод в одно из полей.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, typing, input, oldPrice, ready]);

  // Скан в открытой панели: товар ещё не выбран — выбирается; другой товар — подсказка; неизвестный код — сообщение.
  const scan = async (code: string) => {
    setError(null);
    let b;
    try {
      b = await api.barcode(session, code);
    } catch {
      return setError(noBarcodeText(code, tr("common.barcode_not_found_search", { q: code })));
    }
    if (product) {
      if (b.product_id !== product.product_id) setError(tr("common.other_product_scanned"));
      return;
    }
    // Отмечают несколько — скан отмечает ещё один, и на странице общей цены тоже.
    if (picking && picked.size > 0) {
      const row = goods.goods?.find((g) => g.product_id === b.product_id);
      if (!row) return setError(tr("common.nothing_in_stock"));
      setPicked((ids) => new Set([...ids, row.product_id]));
      return setMany((rows) => (rows && !rows.includes(row) ? [...rows, row] : rows));
    }
    const c = await api.product(session, b.product_id);
    const p = (await api.searchProducts(session, c.article)).find((x) => x.product_id === b.product_id) ?? null;
    if (!p || p.skus.every((s) => s.qty <= 0)) return setError(tr("revalue.zero_stock", { c: c.name }));
    setProduct(p);
  };
  // Скан, пришедший до открытия панели, уже обработан страницей.
  const openedAt = useRef(Date.now());
  useEffect(() => {
    if (scanned && scanned.seq > openedAt.current) void scan(scanned.code);
    // Только на новый скан.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanned?.seq]);

  // Количество — остаток каждого размера (ADR-0022 п. 2); размеры без остатка, которые уже в документе, — с 0.
  // Проведённая — количество, зафиксированное при проведении.
  const qty: Record<string, number> =
    view && edit
      ? edit.qty
      : Object.fromEntries((product?.skus ?? []).filter((s) => s.qty > 0 || (edit && s.sku_id in edit.qty)).map((s) => [s.sku_id, Math.max(0, s.qty)]));
  const total = Object.values(qty).reduce((a, b) => a + b, 0);
  const zeroSizes = (product?.skus ?? []).filter((s) => s.qty <= 0).map((s) => s.size_label ?? "—");
  // Наценка и «ниже закупочной» — от последней закупочной; средняя себестоимость остатка — отдельной строкой (замечание 7 к b1.2).
  const cost = product?.last_cost ?? null;
  const avgCost = product?.avg_cost ?? null;
  // Одна строка под ценой: неверная цена — ошибка, и сравнивать её с закупочной незачем (замечание 410).
  const priceNote = numberError(price, mr) ?? priceErr;
  const below = priceNote === null && seeCost && cost !== null && newPrice !== null && newPrice > 0 && newPrice < cost;
  const bp = parseBp(pct);

  // Телефон: отмечают один или несколько товаров. Один — своя цена, несколько — процент и причина на всех.
  const picking = phone !== null && !product && !edit;
  const [find, setFind] = useState(mode.kind === "add" && mode.find === true);
  const goods = useGoods(session, picking);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [leaving, setLeaving] = useState(false);
  const [many, setMany] = useState<ProductRow[] | null>(null);
  const back = () => {
    setProduct(null);
    setCard(null);
    setPrice("");
    setPct("");
    setTyping(null);
    setError(null);
  };
  const further = async () => {
    setLeaving(false);
    setError(null);
    const rows = (goods.goods ?? []).filter((g) => picked.has(g.product_id));
    if (rows.length !== 1) return setMany(rows);
    try {
      const p = await stockOf(session, rows[0]);
      if (p) setProduct(p);
      else setError(tr("common.nothing_in_stock"));
    } catch {
      setError(tr("common.load_one_failed"));
    }
  };

  const addPhoto = async (f: File) => {
    setUploading(true);
    setError(null);
    try {
      const ref = await api.uploadFile(session, await compress(f));
      setPhotoIds((p) => [...p, ref.id].slice(0, 4));
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("common.photo_not_loaded"));
    } finally {
      setUploading(false);
    }
  };

  const submit = () => {
    setError(null);
    if (!product) return setError(tr("common.find_product"));
    // Ошибка — под новой ценой, курсор — в неё (замечания 406, 407).
    if (priceErr || numberError(price, mr)) return scrollToFirstError();
    if (newPrice === null) {
      setPriceErr(tr("revalue.enter_new_price"));
      return scrollToFirstError();
    }
    // Изменение больше ±100 % — «Точно?» (замечание 2 к b1.3).
    const change = oldPrice > 0 ? ((newPrice - oldPrice) * 100) / oldPrice : 0;
    if (Math.abs(change) > 100 && !bigChecked.current) return setAskBig(Math.round(change));
    bigChecked.current = false;
    if (!reason) {
      setReasonErr(tr("kit.choose_reason"));
      return scrollToFirstError();
    }
    onSave(edit, {
      product_id: product.product_id,
      name: product.name,
      article: product.article,
      sale_price: oldPrice,
      new_price: newPrice,
      reason_id: reason,
      comment: comment.trim() || null,
      photo_file_ids: photoIds,
      qty,
    });
  };

  const label = (list: [string, string][], v: string) => list.find(([k]) => k === v)?.[1] ?? v;
  const rows: SizeRow[] = (product?.skus ?? []).filter((s) => !view || s.sku_id in qty).map((s) => ({
    key: s.sku_id,
    size: s.size_label ?? "—",
    stock: `${formatCount(s.qty)} ${plural(s.qty, FORMS)}`,
    barcode: s.barcode ?? "—",
    ntin: "—",
    qty: qty[s.sku_id] ?? 0,
    off: (qty[s.sku_id] ?? 0) === 0,
  }));
  const shown = (k: string) => !sizeView.hidden.includes(k);

  const title = picking ? tr("stock.pick_products") : view || edit ? tr("revalue.line_title") : tr("common.add_product");
  const subtitle = edit ? edit.name : product ? product.name : phone ? (picked.size ? tr("promos.picked", { count: picked.size }) : undefined) : tr("common.panel_hint");
  if (many) return <GroupPrice step session={session} goods={many} reasons={choices} onSave={onSaveMany} onClose={() => setMany(null)} />;

  return (
    <FormPanel
      doc
      step={mode.kind === "add" && !mode.scan && product !== null}
      readOnly={view}
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      // «Итого: 2 пары»; без новой цены добавлять нечего — кнопка неактивна (замечания 52, 80 к b1.6).
      remove={!view && edit ? { label: tr("common.remove_from_doc"), onClick: () => onRemove(edit) } : undefined}
      dockStart={picking ? pickTools(phone, find, setFind) : undefined}
      // Телефон: «Назад» из товара — к списку.
      onCancel={picking && picked.size > 0 ? () => setLeaving(true) : phone && mode.kind === "add" && !mode.scan && product ? back : undefined}
      total={view || picking ? undefined : `${product ? total : 0} ${plural(product ? total : 0, FORMS)}`}
      primary={picking ? (picked.size ? { label: tr("stock.next"), next: true, onClick: () => void further() } : undefined) : {
        // Как в приходе: кнопка не гаснет, без количества — без «· 0»; нажатие показывает, чего не хватает (замечание 239).
        label: !product || total === 0 ? (edit ? tr("kit.save") : tr("revalue.add")) : edit ? tr("common.save_total", { total, forms: plural(total, FORMS) }) : tr("revalue.add_total", { total }),
        disabled: uploading,
        onClick: submit,
      }}
      error={error}
    >
      {picking ? (
        <>
          <GoodsPick list={goods} find={find} picked={picked} off={inDoc} offTag={tr("revalue.already_in")} onPicked={setPicked} />
          {leaving && <LeavePicked onAdd={() => void further()} onDrop={onClose} onStay={() => setLeaving(false)} />}
        </>
      ) : !product && !edit ? (
        <PanelSection title={tr("common.find_product")}>
          {/* Один поиск во всех документах (ADR-0031 п. 4); поле сканирования в фокусе. */}
          <ProductSearch
            label={tr("common.find_product")}
            placeholder={tr("common.search_placeholder")}
            search={(q) => api.searchProducts(session, q)}
            exact={exactGoods}
            keyOf={(p) => p.product_id}
            onPick={(p) => setProduct(p)}
            onCode={(code) => void scan(code)}
            empty={tr("common.nothing_in_stock")}
            renderRow={(p) => {
              const left = p.skus.reduce((a, s) => a + s.qty, 0);
              return (
                <ProductResult
                  name={p.name}
                  meta={[goodsArticles(p), p.product_type, tr("common.in_stock_left", { left: formatCount(left), left2: plural(left, FORMS) })].filter(Boolean).join(" · ")}
                  sizes={p.skus
                    .filter((s) => s.qty > 0)
                    .map((s) => ({
                      key: s.sku_id,
                      label: s.size_label ?? "—",
                      ariaLabel: tr("common.line_size", { l: p.name, sizeLabel: s.size_label ?? "—" }),
                      onClick: () => setProduct(p),
                    }))}
                />
              );
            }}
          />
          <div className="uk-wo-scan">
            <span aria-hidden="true">▥</span> {tr("common.scan_hint")}
          </div>
        </PanelSection>
      ) : (
        <>
          {card && (
            <>
              <ProductSummary
                name={card.name}
                meta={[goodsArticles(card), card.product_type, card.supplier].filter(Boolean).join(" · ")}
                photo={cardPhoto}
                href={card.is_draft ? undefined : `#/stock/products/${card.id}`}
                hint={card.is_draft ? tr("common.card_after_post") : undefined}
              />
              <DisclosureRow title={tr("common.attributes_and_description")}>
                {(
                  [
                    [tr("common.category"), card.category],
                    [tr("common.gender"), label(GENDERS, card.gender)],
                    [tr("common.season"), label(SEASONS, card.season)],
                    [tr("common.color"), card.color],
                    [tr("common.material"), card.material],
                    [tr("common.brand"), card.brand],
                    [tr("common.country"), card.country],
                    ...card.attributes.map((a): [string, string] => [a.name, a.value]),
                    [tr("kit.description"), card.description],
                  ] as [string, string | null][]
                )
                  .filter(([, v]) => v)
                  .map(([k, v]) => (
                    <div key={k} className="uk-contents">
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
              </DisclosureRow>
            </>
          )}
          <PanelSection
            title={tr("kit.sizes_and_qty")}
            tools={
              <ColumnsMenu
                columns={[
                  { key: "size", title: tr("kit.size"), locked: true },
                  { key: "stock", title: tr("kit.in_stock_col") },
                  { key: "barcode", title: tr("kit.barcode") },
                  { key: "ntin", title: tr("kit.ntin") },
                  { key: "qty", title: tr("kit.quantity"), locked: true },
                ]}
                order={sizeView.order}
                hidden={sizeView.hidden}
                onChange={(n) => {
                  const v = { ...sizeView, order: n.order, hidden: n.hidden };
                  setSizeView(v);
                  prefs.saveListView(SIZES, v);
                }}
                onReset={() => {
                  setSizeView({ order: SIZE_COLS, hidden: HIDDEN, perPage: 50 });
                  prefs.saveListView(SIZES, null);
                }}
              />
            }
          >
            <SizeTable rows={rows} qtyHead={tr("kit.quantity")} showStock={shown("stock")} showBarcode={shown("barcode")} showNtin={shown("ntin")} />
          </PanelSection>
          <PanelSection title={tr("revalue.new_price")}>
            <div className="uk-rv-price" data-field-error={!view && priceNote ? "" : undefined}>
              <span className="uk-rv-price__old">
                {tr("common.now")} <strong>{formatMoney(oldPrice)}</strong>
              </span>
              <span aria-hidden="true" className="uk-rv-price__arrow">
                →
              </span>
              {/* «₸» у цены — как «%» у процента (замечание 52 к b1.6). */}
              <span className="uk-rv-money-field">
                <MoneyInput
                  className="uk-rv-price__new"
                  aria-label={tr("revalue.new_price")}
                  aria-invalid={priceErr ? true : undefined}
                  showError={false}
                  value={price}
                  readOnly={view}
                  onChange={(v) => {
                    setTyping("price");
                    setPrice(v);
                  }}
                />
                <span aria-hidden="true">{currencySign()}</span>
              </span>
              <span className={`uk-rv-pct${bp !== null && bp > 0 ? " uk-rv-pct--up" : ""}`}>
                <PercentInput
                  aria-label={tr("revalue.change_percent")}
                  value={pct}
                  readOnly={view}
                  onChange={(v) => {
                    setTyping("pct");
                    setPct(v.replace("-", "−"));
                  }}
                />
                <span aria-hidden="true">%</span>
              </span>
            </div>
            {/* Закупочная и себестоимость — одним столбиком под ценой, предупреждение — после них (замечание 200). */}
            {seeCost && (cost !== null || avgCost !== null) && (
              <div className="uk-rv-facts">
                {cost !== null && <span>{tr("revalue.last_cost")} {formatMoney(cost)}</span>}
                {avgCost !== null && <span>{tr("common.average_cost_label")} {formatMoney(avgCost)}</span>}
              </div>
            )}
            {/* Цена — одна на товар: меняется и у размеров без остатка, их новый приход — по новой цене
                (ADR-0037 п. 4, замечание 250). Только когда такие размеры есть. */}
            {!view && zeroSizes.length > 0 && (
              <div className="uk-rv-facts" role="note">
                <span>{tr("revalue.price_whole_product")} {zeroSizes.join(", ")}</span>
              </div>
            )}
            {!view && (
              <div className="uk-rv-note">
                {priceNote ? (
                  <span className="uk-sp__err uk-sp__err--block" role="alert">
                    {priceNote}
                  </span>
                ) : (
                  below && (
                    <span className="uk-sp__warn" role="status">
                      {tr("common.below_cost_by")} {formatMoney((cost ?? 0) - (newPrice ?? 0))}
                    </span>
                  )
                )}
              </div>
            )}
          </PanelSection>
          <PanelSection title={tr("kit.reason")}>
            <div className="uk-wo-reasons" role="radiogroup" aria-label={tr("kit.reason")} data-field-error={reasonErr ? "" : undefined}>
              {/* Проведённая — только выбранная причина (макет RevalueDone). */}
              {/* Проведённый документ — причина текстом-таблеткой, а не нажатой кнопкой (замечание 58 к b1.6). */}
              {view
                ? choices
                    .filter((r) => r.id === reason)
                    .map((r) => (
                      <span key={r.id} className="uk-pill uk-pill--mute">
                        {reasonTitle(r.name)}
                      </span>
                    ))
                : choices.map((r) => (
                    <Pill
                      radio
                      key={r.id}
                      selected={reason === r.id}
                      onClick={() => {
                        setReason(r.id);
                        setReasonErr(null);
                      }}
                    >
                      {reasonTitle(r.name)}
                    </Pill>
                  ))}
            </div>
            {/* Ошибка — у поля «Причина», место под неё есть заранее (замечание 38 к b1.6). */}
            {!view && (
              <span className={reasonErr ? "uk-sp__err uk-sp__err--block uk-sp__slot" : "uk-sp__under uk-sp__err--block uk-sp__slot"} role={reasonErr ? "alert" : undefined}>
                {reasonErr ?? ""}
              </span>
            )}
            {/* Фото — только при причине «Мелкий дефект» (замечание 205); проведённая без фото — блока нет. */}
            {(photos.length > 0 || (!view && defect)) && (
              <PhotoPicker
                urls={photos}
                busy={uploading}
                caption={tr("revalue.defect_photo_word")}
                onAdd={view ? undefined : (f) => void addPhoto(f)}
                onRemove={view ? undefined : (i) => setPhotoIds((p) => p.filter((_, k) => k !== i))}
                onOpen={setViewer}
              />
            )}
            {viewer !== null && <PhotoViewer urls={photos} start={viewer} title={tr("revalue.defect_photo")} onClose={() => setViewer(null)} />}
            {(!view || comment !== "") && (
              <PanelRow label={tr("common.comment")} wide>
                {(id) => <input id={id} maxLength={500} value={comment} readOnly={view} onChange={(e) => setComment(e.target.value)} />}
              </PanelRow>
            )}
          </PanelSection>
        </>
      )}
      {askBig !== null && (
        <ConfirmDialog
          title={tr("common.are_you_sure")}
          text={tr("revalue.big_change", { askBig: askBig > 0 ? "+" : "", askBig2: askBig })}
          okLabel={tr("revalue.price_correct")}
          danger={false}
          pin={false}
          onConfirm={async () => {
            setAskBig(null);
            bigChecked.current = true;
            submit();
          }}
          onClose={() => setAskBig(null)}
        />
      )}
    </FormPanel>
  );
}
