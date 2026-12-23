import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  SizePills,
  Button,
  ColumnsMenu,
  ConfirmDialog,
  DataTable,
  ErrorBanner,
  fold,
  formatMoney,
  Icon,
  IconButton,
  labelPaper,
  listPrinters,
  PickList,
  plural,
  printPage,
  scrollToFirstError,
  ProductSearch,
  Skeleton,
  Toast,
  useScanner,
  type Column,
  type PrintResult,
  type SystemPrinter,
  QtyStepper,
  PaperGrid,
  Pill,
  ChoiceTile,
  Segmented,
} from "@retail/ui-kit";
import { api, type LabelItem } from "../../../api/client";
import { useCrumbs } from "../../../app/crumbs";
import { prefs, type ListView } from "../../../app/prefs";
import { errorText, type StockEnv } from "../env";
import { KIND_BY_TYPE, numSuffix, stockHref } from "../kinds";
import { LABEL_FIELDS, LABEL_KINDS, PRICE_MODES, REQUIRED_FIELD, fitsKind, isLabelPrinter, kindOf, sheetFor, type LabelField, type LabelKindKey, type PriceMode } from "./kinds";
import { LabelView } from "./LabelView";
import { PrintArea } from "../../../app/PrintArea";
import { tr, trForms } from "../../../i18n";

/**
 * Печать этикеток (макеты Labels, LabelsPromo, LabelsFree; ТЗ 10.4; ADR-0023, ADR-0025): «1. Что печатаем» — пачка
 * из проведённого прихода или переоценки или поштучно сканером (повторный скан +1); «2. Вид и размер» — восемь видов;
 * «3. Что на этикетке» — цена, поля (запоминаются для магазина), принтер и превью. Печать — окно печати системы:
 * термопринтер этикеток (этикетка на страницу) или обычный принтер на листе A4 наклеек.
 */

interface Row extends LabelItem {
  key: string;
}

const FORMS: [string, string, string] = trForms("labels.label_forms");
const LABEL_QTY = { decimals: 0, min: 1, max: 999 };
/** Образец для превью, пока список пуст (макет LabelsFree). */
const SAMPLE: Row = {
  key: "sample",
  sku_id: "",
  product_id: "",
  name: tr("labels.sample_name"),
  article: "0000",
  color: tr("common.sample_color"),
  season: "demi",
  sizes: [
    { label: "37", in_stock: false },
    { label: "38", in_stock: true },
    { label: "39", in_stock: true },
  ],
  size_label: "38",
  barcode: "2000000000015",
  location_code: "A1",
  material: tr("labels.sample_material"),
  brand: tr("common.brand"),
  price: 2_200_000,
  old_price: 2_400_000,
  qty: 1,
};
const COLS = ["name", "size", "code", "place", "price", "qty"];
const SOURCE_FORMS: Record<string, [string, string]> = { receipt: [tr("labels.of_receipt"), tr("common.receipt")], revalue: [tr("labels.of_revaluation"), tr("common.revaluation")] };

/** «Цена»: у строки с «было» — «19 200 ₸ · было 24 000 ₸» (ADR-0025 п. 6). */
export function priceText(r: Pick<LabelItem, "price" | "old_price">): string {
  return r.old_price !== null && r.old_price !== r.price ? tr("labels.price_was", { price: formatMoney(r.price), oldPrice: formatMoney(r.old_price) }) : formatMoney(r.price);
}

/**
 * `from` — открыт из «Товаров» («Поделиться» → «Этикетки», ADR-0026 п. 6) или из карточки товара (ADR-0027 п. 5):
 * путь «Склад › Товары › [товар ›] Печать этикеток»; `skus` — размеры в наличии, по одной этикетке.
 */
export function Labels({
  env,
  docId,
  from = null,
  productId = null,
  skus = [],
}: {
  env: StockEnv;
  docId: string | null;
  /** `products` — из списка товаров, `product` — из карточки товара (ADR-0027 п. 5). */
  from?: string | null;
  productId?: string | null;
  skus?: string[];
}) {
  const fromProducts = from === "products" || from === "product";
  const [rows, setRows] = useState<Row[]>([]);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [doc, setDoc] = useState<{ type: string; number: number | null } | null>(null);
  const [loading, setLoading] = useState(docId !== null || skus.length > 0);
  const [error, setError] = useState<string | null>(null);
  const [kindKey, setKindKey] = useState<LabelKindKey>("classic");
  const [mode, setMode] = useState<PriceMode | null>(null);
  const [saved, setSaved] = useState<Partial<Record<LabelKindKey, LabelField[]>>>({});
  const [printer, setPrinter] = useState<"thermal" | "a4">("thermal");
  /** Принтеры системы (в браузере — `null`) и выбранный; `""` — «Другой принтер…» (окно печати системы). */
  const [printers, setPrinters] = useState<SystemPrinter[] | null>(null);
  const [printerName, setPrinterName] = useState("");
  const [sending, setSending] = useState(false);
  /** Больше 200 этикеток за раз — «Точно?» (замечание 22 к b1.3). */
  const [askBig, setAskBig] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [view, setView] = useState<ListView>(() => prefs.listView("labels.rows") ?? { order: COLS, hidden: [], perPage: 50 });
  const clearToast = useCallback(() => setToast(null), []);
  // Окружение раздела пересоздаётся при каждой перерисовке: загрузка зависит только от сессии и документа — иначе
  // список перезагружался бы и сбрасывал добавленные вручную этикетки.
  const envRef = useRef(env);
  envRef.current = env;
  const session = env.session;

  const kind = kindOf(kindKey);
  // Штрихкод — всегда; на маленькой этикетке — только то, что помещается (замечание 8 к b1.2).
  const fields = [...new Set([...(saved[kindKey] ?? kind.fields), REQUIRED_FIELD])].filter((f) => fitsKind(kind, f));
  // «Очистить список» — 10 с можно вернуть (замечания 14, 65 к b1.2).
  const [cleared, setCleared] = useState<{ rows: Row[]; off: Set<string> } | null>(null);
  useEffect(() => {
    if (!cleared) return;
    const t = window.setTimeout(() => setCleared(null), 10_000);
    return () => window.clearTimeout(t);
  }, [cleared]);
  const priceMode = mode ?? kind.mode;
  const src = doc ? SOURCE_FORMS[doc.type] : null;

  useCrumbs(
    src && doc
      ? [{ label: tr("kit.stock"), href: "#/stock" }, { label: src[1], href: stockHref(KIND_BY_TYPE[doc.type]) }, { label: tr("common.print_labels") }]
      : fromProducts
        ? [
            { label: tr("kit.stock"), href: "#/stock" },
            { label: tr("common.goods"), href: stockHref("products") },
            ...(from === "product" && productId && rows[0] ? [{ label: rows[0].name, href: stockHref("products", productId) }] : []),
            { label: tr("common.print_labels") },
          ]
        : [{ label: tr("kit.stock"), href: "#/stock" }, { label: tr("common.print_labels") }],
  );
  const skuKey = skus.join(",");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const settings = await api.labelFields(session);
      setSaved(Object.fromEntries(settings.map((s) => [s.kind, s.fields as LabelField[]])));
      if (docId) {
        const [d, items] = await Promise.all([api.document(session, docId), api.labels(session, docId)]);
        setDoc({ type: d.doc_type, number: d.number });
        setRows(items.map((i) => ({ ...i, key: i.sku_id })));
        // Переоценка: есть строка со старой ценой (уценка) — «Акция», иначе «Классика» (ADR-0023 п. 3).
        if (d.doc_type === "revalue") setKindKey(items.some((i) => i.old_price !== null) ? "promo" : "classic");
      } else if (skuKey) {
        // Выбранные товары из «Товаров»: этикеток — по остатку размера (замечание 22 к b1.3, вместо одной по ADR-0026 п. 6).
        const items = await api.labelsOf(session, skuKey.split(","), true);
        setRows(items.map((i) => ({ ...i, key: i.sku_id })));
      }
    } catch (e) {
      const t = errorText(envRef.current, e, tr("labels.load_failed"));
      if (t) setError(t);
    } finally {
      setLoading(false);
    }
  }, [session, docId, skuKey]);

  useEffect(() => {
    void load();
  }, [load]);

  // Одна этикетка размера: уже в списке — +1, иначе данные этикетки с сервера (цена, размеры в наличии).
  const addOne = async (skuId: string, label: string) => {
    if (rows.some((r) => r.sku_id === skuId)) {
      setRows((rs) => rs.map((r) => (r.sku_id === skuId ? { ...r, qty: r.qty + 1 } : r)));
      setOff((o) => new Set([...o].filter((k) => k !== skuId)));
      setToast(tr("labels.one_more", { label }));
      return;
    }
    try {
      const [item] = await api.labelsOf(session, [skuId]);
      if (!item) return;
      setRows((rs) => [...rs, { ...item, key: item.sku_id }]);
      setPreview(item.sku_id);
      setToast(tr("labels.one_added", { label }));
    } catch (e) {
      const t = errorText(env, e, tr("labels.add_failed"));
      if (t) setToast(t);
    }
  };

  const find = async (q: string, scanned: boolean) => {
    if (q.trim().length < 2) return;
    try {
      const r = await api.searchProducts(session, q.trim());
      const byCode = r.flatMap((p) => p.skus.filter((s) => s.barcode === q.trim()).map((s) => [p, s] as const));
      if (byCode.length === 1) {
        const [p, s] = byCode[0];
        await addOne(s.sku_id, `${p.name}${s.size_label ? ` · ${s.size_label}` : ""}`);
      } else if (scanned && r.length === 0) {
        setToast(tr("common.barcode_not_found_search", { q: q.trim() }));
      }
    } catch (e) {
      const t = errorText(env, e, tr("labels.find_product_failed"));
      if (t) setToast(t);
    }
  };

  useScanner((code) => void find(code, true));

  const printing = rows.filter((r) => !off.has(r.key));
  const total = printing.reduce((n, r) => n + r.qty, 0);
  const noSale = (() => {
    const all = new Set(printing.map((r) => r.product_id));
    const withSale = new Set(printing.filter((r) => r.old_price !== null && r.old_price > r.price).map((r) => r.product_id));
    return { total: all.size, without: all.size - withSale.size };
  })();
  // Список пуст — превью на образце, как в макете LabelsFree.
  const shown = rows.find((r) => r.key === preview) ?? rows[0] ?? SAMPLE;
  const sample = shown === SAMPLE;
  // Включённые поля, пустые у товара в превью, — подсказка (замечание 68 к b1.2).
  const valueOf: Partial<Record<LabelField, (r: Row) => unknown>> = { sku: (r) => r.article, color: (r) => r.color, mat: (r) => r.material, maker: (r) => r.brand, place: (r) => r.location_code };
  const emptyFields = fields.filter((f) => valueOf[f] && !valueOf[f]?.(shown)).map((f) => (LABEL_FIELDS.find(([k]) => k === f)?.[1] ?? f).toLowerCase());
  const sheet = sheetFor(kind);

  // Поля вида запоминаются для магазина, на сервере (ADR-0025 п. 5).
  const toggleField = async (f: LabelField) => {
    const next = fields.includes(f) ? fields.filter((x) => x !== f) : [...fields, f];
    setSaved((s) => ({ ...s, [kindKey]: next }));
    try {
      await api.saveLabelFields(session, { kind: kindKey, fields: next });
    } catch (e) {
      const t = errorText(env, e, tr("labels.fields_save_failed"));
      if (t) setToast(t);
    }
  };

  // Принтеры системы; для вида этикетки — запомненный принтер, иначе принтер по умолчанию (ADR-0031 п. 1).
  useEffect(() => {
    void listPrinters().then(setPrinters);
  }, []);
  useEffect(() => {
    if (!printers) return;
    const saved = prefs.labelPrinter(kindKey);
    const has = (n: string | null) => n !== null && (n === "" || printers.some((p) => p.name === n));
    const name = has(saved) ? (saved as string) : (printers.find((p) => p.isDefault)?.name ?? printers[0]?.name ?? "");
    setPrinterName(name);
    if (name) setPrinter(isLabelPrinter(name) ? "thermal" : "a4");
  }, [printers, kindKey]);

  // «Отправлено» и отметка «Напечатаны» — только когда система приняла задание; отменили — ничего (ADR-0031 п. 1).
  const print = async () => {
    const style = document.createElement("style");
    style.textContent = printer === "thermal" ? `@page { size: ${kind.w}mm ${kind.h}mm; margin: 0; }` : "@page { size: A4; margin: 0; }";
    document.head.appendChild(style);
    setSending(true);
    let result: PrintResult;
    try {
      result = await printPage(() => style.remove(), printer === "thermal" ? labelPaper(kind.w, kind.h) : labelPaper(210, 297), printerName || null);
    } catch (e) {
      setToast(e instanceof Error ? e.message : tr("kit.print_failed"));
      return;
    } finally {
      setSending(false);
    }
    if (result !== "printed") return;
    if (docId) {
      try {
        await api.labelsPrinted(session, docId, total);
      } catch (e) {
        const msg = errorText(env, e, tr("labels.mark_printed_failed"));
        if (msg) setToast(msg);
      }
    }
    setToast(tr("labels.sent_to_print", { total, total2: plural(total, FORMS), kind: kind.title, printerName: printerName ? ` · ${printerName}` : "" }));
  };

  const columns: Column<Row>[] = useMemo(
    () => [
      {
        key: "name",
        title: tr("kit.product"),
        wrap: true,
        // Строка целиком — кнопка превью (DataTable `onRowClick`).
        render: (r) => <span className="uk-lbls__name">{r.name}</span>,
      },
      { key: "size", title: tr("kit.size"), render: (r) => <SizePills sizes={[{ label: r.size_label ?? "—" }]} /> },
      { key: "code", hideBelow: 760, title: tr("kit.barcode"), render: (r) => <span className="uk-lbls__code">{r.barcode ?? "—"}</span> },
      { key: "place", hideBelow: 900, title: tr("common.place"), render: (r) => r.location_code ?? "—" },
      { key: "price", hideBelow: 700, title: tr("kit.price"), render: (r) => priceText(r) },
      {
        key: "qty",
        title: tr("labels.how_many"),
        render: (r) => (
          <QtyStepper
            label={tr("labels.how_many_for", { r: r.name, sizeLabel: r.size_label ? ` · ${r.size_label}` : "" })}
            rules={LABEL_QTY}
            value={r.qty}
            onChange={(v) => setRows((rs) => rs.map((x) => (x.key === r.key ? { ...x, qty: v } : x)))}
          />
        ),
      },
      {
        key: "remove",
        title: "",
        width: 52,
        render: (r) => (
          <IconButton label={tr("labels.remove_item", { r: r.name, sizeLabel: r.size_label ? ` · ${r.size_label}` : "" })} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>
            <Icon name="close" size={16} />
          </IconButton>
        ),
      },
    ],
    [],
  );

  const lead =
    docId && !doc
      ? tr("labels.document_loading")
      : src && doc
      ? tr("labels.from_doc_hint", { src: src[0], doc: numSuffix(doc.number) })
      : fromProducts && rows.length
        ? // Пришли из списка товаров с выбранными — так и сказано (замечание 210).
          tr("labels.from_list_hint", { productId: new Set(rows.map((r) => r.product_id)).size, productId2: plural(new Set(rows.map((r) => r.product_id)).size, trForms("common.product_forms")) })
        : tr("labels.no_doc_hint");
  const sourceLine = src && doc ? tr("labels.from_doc_qty", { src: src[0], doc: numSuffix(doc.number) }) : rows.length ? tr("labels.separate_goods") : null;

  return (
    <div className="uk-lbls">
      <header>
        <h1 className="uk-scr-doc__h1">{tr("common.print_labels")}</h1>
        <p className="uk-scr-page__lead">{lead}</p>
      </header>

      {/* Один поиск товара во всех экранах (замечание 26 к b1.2): при вводе, ↓ и Enter, скан — сразу этикетка. */}
      <ProductSearch
        label={tr("labels.scan_or_search")}
        placeholder={tr("labels.scan_or_search_hint")}
        search={(q) => api.searchProducts(session, q)}
        exact={(p, q) => fold(p.article) === fold(q) || p.skus.some((x) => x.barcode === q)}
        keyOf={(p) => p.product_id}
        onPick={(p) => {
          const only = p.skus.length === 1 ? p.skus[0] : null;
          if (only) void addOne(only.sku_id, `${p.name}${only.size_label ? ` · ${only.size_label}` : ""}`);
          else setToast(tr("labels.choose_size_in_search", { p: p.name }));
        }}
        onCode={(code) => void find(code, true)}
        renderRow={(p, done) => (
          <span className="uk-scr-found__row">
            <span className="uk-scr-found__name">
              {p.name} <span className="uk-line-sub">{tr("kit.article_abbr")} {p.article}</span>
            </span>
            <span className="uk-scr-found__sizes">
              {/* Размер — та же таблетка ui-kit, что в поиске списания (замечание 23 к b1.5). */}
              {p.skus.map((x) => (
                <Pill
                  key={x.sku_id}
                  onClick={() => {
                    void addOne(x.sku_id, `${p.name}${x.size_label ? ` · ${x.size_label}` : ""}`);
                    done();
                  }}
                >
                  {x.size_label ?? tr("labels.no_size")}
                </Pill>
              ))}
            </span>
          </span>
        )}
      />

      <section aria-label={tr("labels.what_print")} className="uk-lbls__step">
        <h2 className="uk-lbls__h2">{tr("labels.step_what_print")}</h2>
        {error ? (
          <ErrorBanner message={error} onRetry={() => void load()} />
        ) : loading ? (
          <Skeleton />
        ) : rows.length === 0 ? (
          <div className="uk-card uk-lbls__empty">
            <b>{tr("labels.list_empty")}</b>
            <span>{tr("labels.list_empty_hint")}</span>
          </div>
        ) : (
          <>
            <div className="uk-lbls__srcline">
              <span>{sourceLine}</span>
              <span className="uk-lbls__tools">
                <Button
                  variant="text"
                  onClick={() => {
                    setCleared({ rows, off });
                    setRows([]);
                    setOff(new Set());
                  }}
                >
                  {tr("labels.clear_list")}
                </Button>
                <ColumnsMenu
                  columns={[
                    { key: "name", title: tr("kit.product"), locked: true },
                    { key: "size", title: tr("kit.size") },
                    { key: "code", title: tr("kit.barcode") },
                    { key: "place", title: tr("common.place") },
                    { key: "price", title: tr("kit.price") },
                    { key: "qty", title: tr("labels.how_many"), locked: true },
                  ]}
                  order={view.order}
                  hidden={view.hidden}
                  onChange={(n) => {
                    const v = { ...view, order: n.order, hidden: n.hidden };
                    setView(v);
                    prefs.saveListView("labels.rows", v);
                  }}
                  onReset={() => {
                    setView({ order: COLS, hidden: [], perPage: 50 });
                    prefs.saveListView("labels.rows", null);
                  }}
                />
              </span>
            </div>
            <DataTable
              caption={tr("labels.to_print_list")}
              columns={columns}
              rows={rows}
              rowKey={(r) => r.key}
              selected={new Set(printing.map((r) => r.key))}
              onSelect={(s) => setOff(new Set(rows.filter((r) => !s.has(r.key)).map((r) => r.key)))}
              order={[...view.order, "remove"]}
              rowTone={(r) => (r.key === shown.key ? "active" : undefined)}
              // Вся строка показывает свою этикетку в превью, не только название (замечание 88 к b1.6).
              onRowClick={(r) => setPreview(r.key)}
              rowLabel={(r) => tr("labels.show_label", { r: r.name, sizeLabel: r.size_label ? tr("common.size_suffix", { sizeLabel: r.size_label }) : "" })}
              hidden={view.hidden}
              minWidth={900}
            />
          </>
        )}
      </section>

      {cleared && (
        <div className="uk-undo" role="status">
          <span>{tr("labels.list_cleared")}</span>
          <Button
            variant="text"
            onClick={() => {
              setRows(cleared.rows);
              setOff(cleared.off);
              setCleared(null);
            }}
          >
            {tr("common.revert")}
          </Button>
        </div>
      )}
      <section aria-label={tr("labels.kind_and_size")} className="uk-lbls__step">
        <h2 className="uk-lbls__h2">{tr("labels.step_kind_size")}</h2>
        <div className="uk-lbls__kinds" role="radiogroup" aria-label={tr("labels.kind")}>
          {LABEL_KINDS.map((k) => (
            <ChoiceTile
              key={k.key}
              title={k.title}
              meta={tr("labels.w_h_mm", { w: k.w, h: k.h })}
              desc={k.desc}
              selected={kindKey === k.key}
              onClick={() => {
                setKindKey(k.key);
                setMode(null);
              }}
            />
          ))}
        </div>
      </section>

      <section aria-label={tr("labels.on_label")} className="uk-lbls__step">
        <h2 className="uk-lbls__h2">{tr("labels.step_on_label")}</h2>
        <div className="uk-card uk-lbls__setup">
          <div className="uk-lbls__opts">
            <span className="uk-lbls__label">{tr("kit.price")}</span>
            <Segmented label={tr("kit.price")} value={priceMode} options={PRICE_MODES.map(([m, t]): [PriceMode, string] => [m, t])} onChange={setMode} />
            <span className="uk-lbls__hint">{PRICE_MODES.find(([m]) => m === priceMode)?.[2]}</span>
            {/* «Цена по акции» у товаров без уценки — сразу видно, сколько напечатаются по обычной цене (замечание 129 к b1.6). */}
            {priceMode === "sale" && noSale.total > 0 && noSale.without > 0 && (
              <span className="uk-lbls__warn" role="status">
                {tr("labels.no_promo_warning", { without: noSale.without, total: noSale.total, total2: plural(noSale.total, trForms("labels.of_goods_forms")), without2: noSale.without === 1 ? tr("labels.on_it") : tr("labels.on_them") })}
              </span>
            )}
            <span className="uk-lbls__label">{tr("kit.fields")}</span>
            <div className="uk-lbls__fields">
              {LABEL_FIELDS.map(([f, t]) => {
                const fits = fitsKind(kind, f);
                return (
                  <label key={f} className="uk-lbls__field" title={f === REQUIRED_FIELD ? tr("labels.barcode_always") : fits ? undefined : tr("labels.does_not_fit", { kind: kind.title, w: kind.w, h: kind.h })}>
                    <input type="checkbox" checked={fields.includes(f)} disabled={f === REQUIRED_FIELD || !fits} onChange={() => void toggleField(f)} />
                    {t}
                  </label>
                );
              })}
            </div>
            <span className="uk-lbls__hint">
              {tr("labels.fields_remembered")}{kind.fits ? tr("labels.only_size_barcode_fit", { kind: kind.title, includes: kind.fits.includes("sku") ? tr("labels.and_article") : "" }) : ""}
            </span>
            {emptyFields.length > 0 && !sample && <span className="uk-lbls__hint">{tr("labels.empty_fields", { shown: shown.name, emptyFields: emptyFields.join(", ") })}</span>}
            {printers && (
              <span className="uk-lbls__printer">
                <span>{tr("common.printer")}</span>
                <PickList
                  label={tr("common.printer")}
                  value={printerName}
                  options={[...printers.map((p): [string, string] => [p.name, `${p.name}${p.isDefault ? tr("labels.by_default_suffix") : ""}`]), ["", tr("labels.other_printer")]]}
                  onChange={(v) => {
                    setPrinterName(v);
                    prefs.saveLabelPrinter(kindKey, v);
                  }}
                />
              </span>
            )}
            <span className="uk-lbls__printer">
              <span>{tr("labels.paper")}</span>
              <PickList
                label={tr("labels.paper")}
                value={printer}
                options={[
                  ["thermal", tr("labels.paper_label")],
                  ["a4", tr("labels.paper_a4")],
                ]}
                onChange={(v) => setPrinter(v as "thermal" | "a4")}
              />
            </span>
            {printer === "a4" && <span className="uk-lbls__hint">{tr("labels.need_sheet")} {sheet.title}{tr("labels.sheet_note")}</span>}
          </div>
          {shown && (
            <div className="uk-lbls__preview">
              <div aria-label={tr("labels.preview")} className="uk-lbls__zoom">
                {/* Пустой список — серый контур без выдуманных данных (замечание 126 к b1.6). */}
                {sample ? <div className="uk-lbls__blank">{tr("labels.choose_product")}</div> : <LabelView item={shown} kind={kind} fields={fields} mode={priceMode} storeName={env.me.store_name} frame />}
              </div>
              <span className="uk-lbls__hint">
                {sample ? tr("labels.preview_empty") : tr("labels.preview_of", { shown: shown.name, sizeLabel: shown.size_label ? ` · ${shown.size_label}` : "" })}
                {!sample && (
                  <>
                    <br />
                    {tr("labels.preview_hint")}
                  </>
                )}
              </span>
            </div>
          )}
        </div>
      </section>

      <div className="uk-card uk-lbls__bar">
        <span>
          {tr("labels.to_print")}{" "}
          <b>
            {total} {plural(total, FORMS)}
          </b>{" "}
          · {kind.title} {kind.w} × {kind.h} {tr("labels.mm")}
        </span>
        <Button variant="primary" disabled={total === 0 || sending} onClick={() => {
            // Неверное «Сколько этикеток» (2,5, 1000) — не печатать, курсор к полю (замечание 1 к b1.4).
            if (document.querySelector('.uk-table [aria-invalid="true"]')) return scrollToFirstError();
            if (total > 200) setAskBig(true);
            else void print();
          }}>
          {tr("labels.print_dot")} {total}
        </Button>
      </div>

      <PrintArea className={`uk-print-area--${printer}`}>
        {printer === "a4" ? (
          <PaperGrid className="uk-lbls-sheet" cols={sheet.cols} w={sheet.w} h={sheet.h} top={sheet.top}>
            {printing.flatMap((r) =>
              Array.from({ length: r.qty }, (_, i) => (
                <span key={`${r.key}-${i}`} className="uk-lbls-sheet__cell">
                  <LabelView item={r} kind={kind} fields={fields} mode={priceMode} storeName={env.me.store_name} />
                </span>
              )),
            )}
          </PaperGrid>
        ) : (
          printing.flatMap((r) =>
            Array.from({ length: r.qty }, (_, i) => <LabelView key={`${r.key}-${i}`} item={r} kind={kind} fields={fields} mode={priceMode} storeName={env.me.store_name} />),
          )
        )}
      </PrintArea>
      {askBig && (
        <ConfirmDialog
          title={tr("labels.print_question", { total, total2: plural(total, FORMS) })}
          text={tr("labels.print_over_200")}
          okLabel={tr("common.do_print")}
          pin={false}
          danger={false}
          onConfirm={async () => {
            setAskBig(false);
            await print();
          }}
          onClose={() => setAskBig(false)}
        />
      )}
      {toast && <Toast message={toast} onDone={clearToast} />}
    </div>
  );
}
