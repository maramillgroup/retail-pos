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
} from "@retail/ui-kit";
import { api, type LabelItem } from "../../../api/client";
import { useCrumbs } from "../../../app/crumbs";
import { prefs, type ListView } from "../../../app/prefs";
import { errorText, type StockEnv } from "../env";
import { KIND_BY_TYPE, numSuffix, stockHref } from "../kinds";
import { LABEL_FIELDS, LABEL_KINDS, PRICE_MODES, REQUIRED_FIELD, fitsKind, isLabelPrinter, kindOf, sheetFor, type LabelField, type LabelKindKey, type PriceMode } from "./kinds";
import { LabelView } from "./LabelView";
import { PrintArea } from "../../../app/PrintArea";

/**
 * Печать этикеток (макеты Labels, LabelsPromo, LabelsFree; ТЗ 10.4; ADR-0023, ADR-0025): «1. Что печатаем» — пачка
 * из проведённого прихода или переоценки или поштучно сканером (повторный скан +1); «2. Вид и размер» — восемь видов;
 * «3. Что на этикетке» — цена, поля (запоминаются для магазина), принтер и превью. Печать — окно печати системы:
 * термопринтер этикеток (этикетка на страницу) или обычный принтер на листе A4 наклеек.
 */

interface Row extends LabelItem {
  key: string;
}

const FORMS: [string, string, string] = ["этикетка", "этикетки", "этикеток"];
const LABEL_QTY = { decimals: 0, min: 1, max: 999 };
/** Образец для превью, пока список пуст (макет LabelsFree). */
const SAMPLE: Row = {
  key: "sample",
  sku_id: "",
  product_id: "",
  name: "Название товара",
  article: "0000",
  color: "чёрный",
  season: "demi",
  sizes: [
    { label: "37", in_stock: false },
    { label: "38", in_stock: true },
    { label: "39", in_stock: true },
  ],
  size_label: "38",
  barcode: "2000000000015",
  location_code: "A1",
  material: "Верх: натуральная кожа",
  brand: "Бренд",
  price: 2_200_000,
  old_price: 2_400_000,
  qty: 1,
};
const COLS = ["name", "size", "code", "place", "price", "qty"];
const SOURCE_FORMS: Record<string, [string, string]> = { receipt: ["прихода", "Приход"], revalue: ["переоценки", "Переоценка"] };

/** «Цена»: у строки с «было» — «19 200 ₸ · было 24 000 ₸» (ADR-0025 п. 6). */
export function priceText(r: Pick<LabelItem, "price" | "old_price">): string {
  return r.old_price !== null && r.old_price !== r.price ? `${formatMoney(r.price)} · было ${formatMoney(r.old_price)}` : formatMoney(r.price);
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
      ? [{ label: "Склад", href: "#/stock" }, { label: src[1], href: stockHref(KIND_BY_TYPE[doc.type]) }, { label: "Печать этикеток" }]
      : fromProducts
        ? [
            { label: "Склад", href: "#/stock" },
            { label: "Товары", href: stockHref("products") },
            ...(from === "product" && productId && rows[0] ? [{ label: rows[0].name, href: stockHref("products", productId) }] : []),
            { label: "Печать этикеток" },
          ]
        : [{ label: "Склад", href: "#/stock" }, { label: "Печать этикеток" }],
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
      const t = errorText(envRef.current, e, "Не удалось загрузить этикетки");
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
      setToast(`Ещё одна этикетка: ${label}`);
      return;
    }
    try {
      const [item] = await api.labelsOf(session, [skuId]);
      if (!item) return;
      setRows((rs) => [...rs, { ...item, key: item.sku_id }]);
      setPreview(item.sku_id);
      setToast(`Добавлена 1 этикетка: ${label}`);
    } catch (e) {
      const t = errorText(env, e, "Не удалось добавить этикетку");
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
        setToast(`Штрихкод ${q.trim()} не найден — проверьте этикетку или найдите товар поиском`);
      }
    } catch (e) {
      const t = errorText(env, e, "Не удалось найти товар");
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
      const t = errorText(env, e, "Не удалось запомнить поля");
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
      setToast(e instanceof Error ? e.message : "Печать не удалась — попробуйте ещё раз");
      return;
    } finally {
      setSending(false);
    }
    if (result !== "printed") return;
    if (docId) {
      try {
        await api.labelsPrinted(session, docId, total);
      } catch (e) {
        const msg = errorText(env, e, "Не удалось отметить печать в документе");
        if (msg) setToast(msg);
      }
    }
    setToast(`Отправлено на печать: ${total} ${plural(total, FORMS)} · ${kind.title}${printerName ? ` · ${printerName}` : ""}`);
  };

  const columns: Column<Row>[] = useMemo(
    () => [
      {
        key: "name",
        title: "Товар",
        wrap: true,
        // Строка целиком — кнопка превью (DataTable `onRowClick`).
        render: (r) => <span className="uk-lbls__name">{r.name}</span>,
      },
      { key: "size", title: "Размер", render: (r) => <SizePills sizes={[{ label: r.size_label ?? "—" }]} /> },
      { key: "code", hideBelow: 760, title: "Штрихкод", render: (r) => <span className="uk-lbls__code">{r.barcode ?? "—"}</span> },
      { key: "place", hideBelow: 900, title: "Место", render: (r) => r.location_code ?? "—" },
      { key: "price", hideBelow: 700, title: "Цена", render: (r) => priceText(r) },
      {
        key: "qty",
        title: "Сколько этикеток",
        render: (r) => (
          <QtyStepper
            label={`Этикеток: ${r.name}${r.size_label ? ` · ${r.size_label}` : ""}`}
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
          <IconButton label={`Убрать: ${r.name}${r.size_label ? ` · ${r.size_label}` : ""}`} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>
            <Icon name="close" size={16} />
          </IconButton>
        ),
      },
    ],
    [],
  );

  const lead =
    docId && !doc
      ? "Загрузка документа…"
      : src && doc
      ? `Из ${src[0]}${numSuffix(doc.number)}. Можно убрать лишнее, поменять количество или добавить товары сканером`
      : "Без прихода: сканируйте товары, у которых отклеилась или стёрлась этикетка";
  const sourceLine = src && doc ? `Из ${src[0]}${numSuffix(doc.number)} — по количеству штук` : rows.length ? "Отдельные товары" : null;

  return (
    <div className="uk-lbls">
      <header>
        <h1 className="uk-scr-doc__h1">Печать этикеток</h1>
        <p className="uk-scr-page__lead">{lead}</p>
      </header>

      {/* Один поиск товара во всех экранах (замечание 26 к b1.2): при вводе, ↓ и Enter, скан — сразу этикетка. */}
      <ProductSearch
        label="Сканер или поиск"
        placeholder="Отсканируйте товар или найдите: название, артикул — добавится одна этикетка"
        search={(q) => api.searchProducts(session, q)}
        exact={(p, q) => fold(p.article) === fold(q) || p.skus.some((x) => x.barcode === q)}
        keyOf={(p) => p.product_id}
        onPick={(p) => {
          const only = p.skus.length === 1 ? p.skus[0] : null;
          if (only) void addOne(only.sku_id, `${p.name}${only.size_label ? ` · ${only.size_label}` : ""}`);
          else setToast(`«${p.name}»: выберите размер в строке поиска`);
        }}
        onCode={(code) => void find(code, true)}
        renderRow={(p, done) => (
          <span className="uk-scr-found__row">
            <span className="uk-scr-found__name">
              {p.name} <span className="uk-line-sub">арт. {p.article}</span>
            </span>
            <span className="uk-scr-found__sizes">
              {/* Размер — та же таблетка ui-kit, что в поиске списания (замечание 23 к b1.5). */}
              {p.skus.map((x) => (
                <button
                  key={x.sku_id}
                  type="button"
                  className="uk-szp__p uk-wo-size"
                  onClick={() => {
                    void addOne(x.sku_id, `${p.name}${x.size_label ? ` · ${x.size_label}` : ""}`);
                    done();
                  }}
                >
                  {x.size_label ?? "Без размера"}
                </button>
              ))}
            </span>
          </span>
        )}
      />

      <section aria-label="Что печатаем" className="uk-lbls__step">
        <h2 className="uk-lbls__h2">1. Что печатаем</h2>
        {error ? (
          <ErrorBanner message={error} onRetry={() => void load()} />
        ) : loading ? (
          <Skeleton />
        ) : rows.length === 0 ? (
          <div className="uk-card uk-lbls__empty">
            <b>Список пуст</b>
            <span>Отсканируйте товар — добавится одна этикетка. Повторное сканирование добавит ещё одну.</span>
          </div>
        ) : (
          <>
            <div className="uk-lbls__srcline">
              <span>{sourceLine}</span>
              <span className="uk-lbls__tools">
                <button
                  type="button"
                  className="uk-lbls__clear"
                  onClick={() => {
                    setCleared({ rows, off });
                    setRows([]);
                    setOff(new Set());
                  }}
                >
                  Очистить список
                </button>
                <ColumnsMenu
                  columns={[
                    { key: "name", title: "Товар", locked: true },
                    { key: "size", title: "Размер" },
                    { key: "code", title: "Штрихкод" },
                    { key: "place", title: "Место" },
                    { key: "price", title: "Цена" },
                    { key: "qty", title: "Сколько этикеток", locked: true },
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
              caption="Этикетки к печати"
              columns={columns}
              rows={rows}
              rowKey={(r) => r.key}
              selected={new Set(printing.map((r) => r.key))}
              onSelect={(s) => setOff(new Set(rows.filter((r) => !s.has(r.key)).map((r) => r.key)))}
              order={[...view.order, "remove"]}
              rowTone={(r) => (r.key === shown.key ? "active" : undefined)}
              // Вся строка показывает свою этикетку в превью, не только название (замечание 88 к b1.6).
              onRowClick={(r) => setPreview(r.key)}
              rowLabel={(r) => `Показать этикетку: ${r.name}${r.size_label ? `, размер ${r.size_label}` : ""}`}
              hidden={view.hidden}
              minWidth={900}
            />
          </>
        )}
      </section>

      {cleared && (
        <div className="uk-undo" role="status">
          <span>Список очищен</span>
          <button
            type="button"
            onClick={() => {
              setRows(cleared.rows);
              setOff(cleared.off);
              setCleared(null);
            }}
          >
            Отменить
          </button>
        </div>
      )}
      <section aria-label="Вид и размер" className="uk-lbls__step">
        <h2 className="uk-lbls__h2">2. Вид и размер</h2>
        <div className="uk-lbls__kinds" role="radiogroup" aria-label="Вид этикетки">
          {LABEL_KINDS.map((k) => (
            <button
              key={k.key}
              type="button"
              role="radio"
              aria-checked={kindKey === k.key}
              className="uk-lbls__kind"
              onClick={() => {
                setKindKey(k.key);
                setMode(null);
              }}
            >
              <span className="uk-lbls__kind-title">{k.title}</span>
              <span className="uk-lbls__kind-size">
                {k.w} × {k.h} мм
              </span>
              <span className="uk-lbls__kind-desc">{k.desc}</span>
            </button>
          ))}
        </div>
      </section>

      <section aria-label="Что на этикетке" className="uk-lbls__step">
        <h2 className="uk-lbls__h2">3. Что на этикетке</h2>
        <div className="uk-card uk-lbls__setup">
          <div className="uk-lbls__opts">
            <span className="uk-lbls__label">Цена</span>
            <div className="uk-lbls__modes" role="radiogroup" aria-label="Цена">
              {PRICE_MODES.map(([m, t]) => (
                <button key={m} type="button" role="radio" aria-checked={priceMode === m} className="uk-lbls__mode" onClick={() => setMode(m)}>
                  {t}
                </button>
              ))}
            </div>
            <span className="uk-lbls__hint">{PRICE_MODES.find(([m]) => m === priceMode)?.[2]}</span>
            {/* «Цена по акции» у товаров без уценки — сразу видно, сколько напечатаются по обычной цене (замечание 129 к b1.6). */}
            {priceMode === "sale" && noSale.total > 0 && noSale.without > 0 && (
              <span className="uk-lbls__warn" role="status">
                {`У ${noSale.without} из ${noSale.total} ${plural(noSale.total, ["товара", "товаров", "товаров"])} нет акции — на ${noSale.without === 1 ? "него" : "них"} напечатается обычная цена`}
              </span>
            )}
            <span className="uk-lbls__label">Поля</span>
            <div className="uk-lbls__fields">
              {LABEL_FIELDS.map(([f, t]) => {
                const fits = fitsKind(kind, f);
                return (
                  <label key={f} className="uk-lbls__field" title={f === REQUIRED_FIELD ? "Штрихкод нужен всегда — по нему товар находит касса" : fits ? undefined : `Не помещается на «${kind.title}» ${kind.w} × ${kind.h} мм`}>
                    <input type="checkbox" checked={fields.includes(f)} disabled={f === REQUIRED_FIELD || !fits} onChange={() => void toggleField(f)} />
                    {t}
                  </label>
                );
              })}
            </div>
            <span className="uk-lbls__hint">
              Выбор полей запоминается для этого вида этикетки.{kind.fits ? ` На «${kind.title}» помещаются только размер и штрихкод${kind.fits.includes("sku") ? " и артикул" : ""}.` : ""}
            </span>
            {emptyFields.length > 0 && !sample && <span className="uk-lbls__hint">{`У «${shown.name}» не заполнено: ${emptyFields.join(", ")} — на этикетке этих строк не будет.`}</span>}
            {printers && (
              <span className="uk-lbls__printer">
                <span>Принтер</span>
                <PickList
                  label="Принтер"
                  value={printerName}
                  options={[...printers.map((p): [string, string] => [p.name, `${p.name}${p.isDefault ? " — по умолчанию" : ""}`]), ["", "Другой принтер… (окно печати)"]]}
                  onChange={(v) => {
                    setPrinterName(v);
                    prefs.saveLabelPrinter(kindKey, v);
                  }}
                />
              </span>
            )}
            <span className="uk-lbls__printer">
              <span>Бумага</span>
              <PickList
                label="Бумага"
                value={printer}
                options={[
                  ["thermal", "Этикетка на страницу (принтер этикеток)"],
                  ["a4", "Лист A4 наклеек (обычный принтер)"],
                ]}
                onChange={(v) => setPrinter(v as "thermal" | "a4")}
              />
            </span>
            {printer === "a4" && <span className="uk-lbls__hint">Нужен {sheet.title}; этикетка печатается по центру каждой наклейки.</span>}
          </div>
          {shown && (
            <div className="uk-lbls__preview">
              <div aria-label="Превью этикетки" className="uk-lbls__zoom">
                {/* Пустой список — серый контур без выдуманных данных (замечание 126 к b1.6). */}
                {sample ? <div className="uk-lbls__blank">Выберите товар</div> : <LabelView item={shown} kind={kind} fields={fields} mode={priceMode} storeName={env.me.store_name} frame />}
              </div>
              <span className="uk-lbls__hint">
                {sample ? "Отсканируйте товар или найдите его в поиске — здесь появится его этикетка" : `Превью: ${shown.name}${shown.size_label ? ` · ${shown.size_label}` : ""}`}
                {!sample && (
                  <>
                    <br />
                    нажмите на строку другого товара — этикетка покажется здесь
                  </>
                )}
              </span>
            </div>
          )}
        </div>
      </section>

      <div className="uk-card uk-lbls__bar">
        <span>
          К печати:{" "}
          <b>
            {total} {plural(total, FORMS)}
          </b>{" "}
          · {kind.title} {kind.w} × {kind.h} мм
        </span>
        <Button variant="primary" disabled={total === 0 || sending} onClick={() => {
            // Неверное «Сколько этикеток» (2,5, 1000) — не печатать, курсор к полю (замечание 1 к b1.4).
            if (document.querySelector('.uk-table [aria-invalid="true"]')) return scrollToFirstError();
            if (total > 200) setAskBig(true);
            else void print();
          }}>
          Печать · {total}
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
          title={`Напечатать ${total} ${plural(total, FORMS)}?`}
          text="Это больше 200 этикеток. Проверьте «Сколько этикеток» в строках."
          okLabel="Печатать"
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
