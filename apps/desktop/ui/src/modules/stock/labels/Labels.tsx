import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  ColumnsMenu,
  DataTable,
  EmptyState,
  ErrorBanner,
  Icon,
  IconButton,
  Skeleton,
  Toast,
  formatMoney,
  plural,
  useScanner,
  type Column,
  printPage,
  labelPaper,
  listPrinters,
  type PrintResult,
  type SystemPrinter,
} from "@retail/ui-kit";
import { api, type LabelItem, type StockProduct } from "../../../api/client";
import { useCrumbs } from "../../../app/crumbs";
import { prefs, type ListView } from "../../../app/prefs";
import { Stepper } from "../AddPanel";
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
  brand: "Производитель",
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
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<StockProduct[] | null>(null);
  const [kindKey, setKindKey] = useState<LabelKindKey>("classic");
  const [mode, setMode] = useState<PriceMode | null>(null);
  const [saved, setSaved] = useState<Partial<Record<LabelKindKey, LabelField[]>>>({});
  const [printer, setPrinter] = useState<"thermal" | "a4">("thermal");
  /** Принтеры системы (в браузере — `null`) и выбранный; `""` — «Другой принтер…» (окно печати системы). */
  const [printers, setPrinters] = useState<SystemPrinter[] | null>(null);
  const [printerName, setPrinterName] = useState("");
  const [sending, setSending] = useState(false);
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
  const findRef = useRef<HTMLInputElement>(null);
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
        // Выбранные товары из «Товаров»: по одной этикетке на размер в наличии (ADR-0026 п. 6).
        const items = await api.labelsOf(session, skuKey.split(","));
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
        setFound(null);
        setQuery("");
        findRef.current?.focus();
      } else if (scanned && r.length === 0) {
        setToast(`Штрихкод ${q.trim()} не найден — проверьте этикетку или найдите товар поиском`);
      } else {
        setFound(r);
      }
    } catch (e) {
      const t = errorText(env, e, "Не удалось найти товар");
      if (t) setToast(t);
    }
  };

  useScanner((code) => void find(code, true));

  // Поиск при вводе — как в других экранах (замечание 9 к b1.2); Enter и скан — сразу.
  useEffect(() => {
    if (query.trim().length < 2) {
      setFound(null);
      return;
    }
    const t = window.setTimeout(() => void find(query, false), 350);
    return () => window.clearTimeout(t);
    // Поиск — на ввод текста.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const printing = rows.filter((r) => !off.has(r.key));
  const total = printing.reduce((n, r) => n + r.qty, 0);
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
        render: (r) => (
          <button type="button" className="lbls__name" onClick={() => setPreview(r.key)}>
            {r.name}
          </button>
        ),
      },
      { key: "size", title: "Размер", render: (r) => <b>{r.size_label ?? "—"}</b> },
      { key: "code", title: "Штрихкод", render: (r) => <span className="lbls__code">{r.barcode ?? "—"}</span> },
      { key: "place", title: "Место", render: (r) => r.location_code ?? "—" },
      { key: "price", title: "Цена", render: (r) => priceText(r) },
      {
        key: "qty",
        title: "Сколько этикеток",
        render: (r) => (
          <Stepper
            label={`Этикеток: ${r.name}${r.size_label ? ` · ${r.size_label}` : ""}`}
            min={1}
            value={r.qty}
            onChange={(v) => setRows((rs) => rs.map((x) => (x.key === r.key ? { ...x, qty: Math.max(1, v) } : x)))}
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
    <div className="lbls">
      <header>
        <h1 className="doc__h1">Печать этикеток</h1>
        <p className="page__lead">{lead}</p>
      </header>

      <input
        ref={findRef}
        autoFocus
        className="lbls__find"
        type="search"
        aria-label="Сканер или поиск"
        placeholder="Отсканируйте товар или найдите: название, артикул — добавится одна этикетка"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") void find(query, false);
        }}
      />
      {found && (
        <div className="uk-card found-card">
          {found.length === 0 ? (
            <EmptyState text="Ничего не найдено" />
          ) : (
            <ul className="found" aria-label="Найденные товары">
              {found.map((p) => (
                <li key={p.product_id} className="found__row">
                  <span className="found__name">
                    {p.name} <span className="line-sub">арт. {p.article}</span>
                  </span>
                  <span className="found__sizes">
                    {p.skus.map((s) => (
                      <Button key={s.sku_id} variant="secondary" onClick={() => void addOne(s.sku_id, `${p.name}${s.size_label ? ` · ${s.size_label}` : ""}`)}>
                        {s.size_label ?? "без размера"}
                      </Button>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <section aria-label="Что печатаем" className="lbls__step">
        <h2 className="lbls__h2">1. Что печатаем</h2>
        {error ? (
          <ErrorBanner message={error} onRetry={() => void load()} />
        ) : loading ? (
          <Skeleton />
        ) : rows.length === 0 ? (
          <div className="uk-card lbls__empty">
            <b>Список пуст</b>
            <span>Отсканируйте товар — добавится одна этикетка. Повторное сканирование добавит ещё одну.</span>
          </div>
        ) : (
          <>
            <div className="lbls__srcline">
              <span>{sourceLine}</span>
              <span className="lbls__tools">
                <button
                  type="button"
                  className="lbls__clear"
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
      <section aria-label="Вид и размер" className="lbls__step">
        <h2 className="lbls__h2">2. Вид и размер</h2>
        <div className="lbls__kinds" role="radiogroup" aria-label="Вид этикетки">
          {LABEL_KINDS.map((k) => (
            <button
              key={k.key}
              type="button"
              role="radio"
              aria-checked={kindKey === k.key}
              className="lbls__kind"
              onClick={() => {
                setKindKey(k.key);
                setMode(null);
              }}
            >
              <span className="lbls__kind-title">{k.title}</span>
              <span className="lbls__kind-size">
                {k.w} × {k.h} мм
              </span>
              <span className="lbls__kind-desc">{k.desc}</span>
            </button>
          ))}
        </div>
      </section>

      <section aria-label="Что на этикетке" className="lbls__step">
        <h2 className="lbls__h2">3. Что на этикетке</h2>
        <div className="uk-card lbls__setup">
          <div className="lbls__opts">
            <span className="lbls__label">Цена</span>
            <div className="lbls__modes" role="radiogroup" aria-label="Цена">
              {PRICE_MODES.map(([m, t]) => (
                <button key={m} type="button" role="radio" aria-checked={priceMode === m} className="lbls__mode" onClick={() => setMode(m)}>
                  {t}
                </button>
              ))}
            </div>
            <span className="lbls__hint">{PRICE_MODES.find(([m]) => m === priceMode)?.[2]}</span>
            <span className="lbls__label">Поля</span>
            <div className="lbls__fields">
              {LABEL_FIELDS.map(([f, t]) => {
                const fits = fitsKind(kind, f);
                return (
                  <label key={f} className="lbls__field" title={f === REQUIRED_FIELD ? "Штрихкод нужен всегда — по нему товар находит касса" : fits ? undefined : `Не помещается на «${kind.title}» ${kind.w} × ${kind.h} мм`}>
                    <input type="checkbox" checked={fields.includes(f)} disabled={f === REQUIRED_FIELD || !fits} onChange={() => void toggleField(f)} />
                    {t}
                  </label>
                );
              })}
            </div>
            <span className="lbls__hint">
              Выбор полей запоминается для этого вида этикетки.{kind.fits ? ` На «${kind.title}» помещаются только размер и штрихкод${kind.fits.includes("sku") ? " и артикул" : ""}.` : ""}
            </span>
            {emptyFields.length > 0 && !sample && <span className="lbls__hint">{`У «${shown.name}» не заполнено: ${emptyFields.join(", ")} — на этикетке этих строк не будет.`}</span>}
            {printers && (
              <label className="lbls__printer">
                <span>Принтер</span>
                <select
                  value={printerName}
                  onChange={(e) => {
                    setPrinterName(e.target.value);
                    prefs.saveLabelPrinter(kindKey, e.target.value);
                  }}
                >
                  {printers.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.name}
                      {p.isDefault ? " — по умолчанию" : ""}
                    </option>
                  ))}
                  <option value="">Другой принтер… (окно печати)</option>
                </select>
              </label>
            )}
            <label className="lbls__printer">
              <span>Бумага</span>
              <select value={printer} onChange={(e) => setPrinter(e.target.value as "thermal" | "a4")}>
                <option value="thermal">Этикетка на страницу (принтер этикеток)</option>
                <option value="a4">Лист A4 наклеек (обычный принтер)</option>
              </select>
            </label>
            {printer === "a4" && <span className="lbls__hint">Нужен {sheet.title}; этикетка печатается по центру каждой наклейки.</span>}
          </div>
          {shown && (
            <div className="lbls__preview">
              <div aria-label="Превью этикетки" className="lbls__zoom">
                <LabelView item={shown} kind={kind} fields={fields} mode={priceMode} storeName={env.me.store_name} frame />
              </div>
              <span className="lbls__hint">
                {sample ? "Пример этикетки — отсканируйте товар, чтобы увидеть его" : `Превью: ${shown.name}${shown.size_label ? ` · ${shown.size_label}` : ""}`}
                {!sample && (
                  <>
                    <br />
                    нажмите на товар в списке, чтобы посмотреть другой
                  </>
                )}
              </span>
            </div>
          )}
        </div>
      </section>

      <div className="uk-card lbls__bar">
        <span>
          К печати:{" "}
          <b>
            {total} {plural(total, FORMS)}
          </b>{" "}
          · {kind.title} {kind.w} × {kind.h} мм
        </span>
        <Button variant="primary" disabled={total === 0 || sending} onClick={() => void print()}>
          Печать · {total}
        </Button>
      </div>

      <PrintArea className={`print-area--${printer}`}>
        {printer === "a4" ? (
          <div className="lbls-sheet" style={{ gridTemplateColumns: `repeat(${sheet.cols}, ${sheet.w}mm)`, gridAutoRows: `${sheet.h}mm`, paddingTop: `${sheet.top}mm` }}>
            {printing.flatMap((r) =>
              Array.from({ length: r.qty }, (_, i) => (
                <span key={`${r.key}-${i}`} className="lbls-sheet__cell">
                  <LabelView item={r} kind={kind} fields={fields} mode={priceMode} storeName={env.me.store_name} />
                </span>
              )),
            )}
          </div>
        ) : (
          printing.flatMap((r) =>
            Array.from({ length: r.qty }, (_, i) => <LabelView key={`${r.key}-${i}`} item={r} kind={kind} fields={fields} mode={priceMode} storeName={env.me.store_name} />),
          )
        )}
      </PrintArea>
      {toast && <Toast message={toast} onDone={clearToast} />}
    </div>
  );
}
