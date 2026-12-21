import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  SizePills,
  SelectBox,
  ColumnsMenu,
  DataTable,
  FilterField,
  FilterPanel,
  FoundLine,
  Pager,
  ShareDialog,
  ShareSheet,
  XLSX_MIME,
  buildXlsx,
  outputFile,
  formatMoney,
  NumberField,
  numberError,
  parseMoney,
  type NumberRules,
  plural,
  todayIso,
  type Cell,
  type Column,
  type ShareSettings,
  outputSheet,
  sheetPaper,
  sortRows,
  ListScreen,
  Button,
  Pill,
  FormPanel,
  PanelRow,
  PickList,
  Skeleton,
  filtersDiffer,
} from "@retail/ui-kit";
import { useLink } from "../../../api/link";
import { api, type CategoryView, type ProductFilter, type ProductList, type ProductRow, type SupplierView, type UnitView, type SizeScaleView, type ZoneView } from "../../../api/client";
import { useListState } from "../../../app/listState";
import { prefs, type ListView } from "../../../app/prefs";
import { can, errorText, type StockEnv } from "../env";
import { GENDERS, SEASONS as SEASON_LIST, stockHref } from "../kinds";
import { useServerTotals } from "../totals";
import { Choice, dmy } from "../pages/ReceiptList";
import { usePhotos } from "../receipt/photos";
import { PrintArea } from "../../../app/PrintArea";

/**
 * Список товаров (макет Products, ТЗ 9.4, ADR-0026): поиск и скан штрихкода, фильтры «Наличие · Категория ·
 * Сезон · Размер · Поставщик · Цена · Без продаж», «Найдено · пар · на сумму» и «Выбрано», таблица с размерами
 * в наличии, ⚙ (столбец «Место» выключен), «Поделиться» — также «Этикетки» (LabelsFree). Фильтры и итоги
 * считает сервер. Строка открывает карточку товара (ADR-0027).
 */

const LIST = "products";
const FORMS: [string, string, string] = ["товар", "товара", "товаров"];
const STOCK: [string, string][] = [
  ["in", "В наличии"],
  ["low", "Заканчивается"],
  ["out", "Нет в наличии"],
];
const IDLE: [string, string][] = [
  ["30", "30+ дней"],
  ["60", "60+ дней"],
  ["90", "90+ дней"],
];
/** Сезон — одним словом везде: «Осень-весна», без «О/В» (замечание 71 к b1.6); список — общий для склада. */
const SEASONS: [string, string, string][] = SEASON_LIST.map(([k, t]) => [k, t, t]);

interface Filters {
  stock: string;
  /** `c:<id>` — категория со всеми типами, `t:<id>` — тип (ADR-0026 п. 1). */
  category: string;
  season: string;
  /** Пол (замечание 309). */
  gender?: string;
  size: string;
  supplier: string;
  priceFrom: string;
  priceTo: string;
  idle: string;
}

const EMPTY: Filters = { stock: "", category: "", season: "", gender: "", size: "", supplier: "", priceFrom: "", priceTo: "", idle: "" };
/** По умолчанию — «В наличии», как в макете. */
const DEFAULT: Filters = { ...EMPTY, stock: "in" };

function toQuery(f: Filters, q: string): Partial<ProductFilter> {
  return {
    q: q.trim() || null,
    stock: f.stock || null,
    category_id: f.category.startsWith("c:") ? f.category.slice(2) : null,
    type_id: f.category.startsWith("t:") ? f.category.slice(2) : null,
    season: f.season || null,
    gender: f.gender || null,
    size: f.size || null,
    supplier_id: f.supplier || null,
    price_from: parseMoney(f.priceFrom),
    price_to: parseMoney(f.priceTo),
    idle_days: f.idle ? Number(f.idle) : null,
  };
}

/** Цена в фильтре — с тиынами, без минуса. */
const PRICE_RULES: NumberRules = { decimals: 2, min: 0, max: 100_000_000 };

/** «от» больше «до» — под полями; неверное число — у самого поля. */
function rangeError(f: Filters): string | null {
  const e = priceError(f);
  return e === "Проверьте цену" ? null : e;
}

/** Ошибка цены «от — до»: не число или «от» больше «до» (замечание 49 к b1.2); иначе пусто. */
function priceError(f: Filters): string | null {
  if ([f.priceFrom, f.priceTo].some((t) => numberError(t, PRICE_RULES))) return "Проверьте цену";
  const from = parseMoney(f.priceFrom);
  const to = parseMoney(f.priceTo);
  return from !== null && to !== null && from > to ? "Цена «от» больше цены «до»" : null;
}

function pricesOk(f: Filters): boolean {
  return priceError(f) === null;
}

/** Выбранные размеры: «37;38» — несколько сразу (замечание 49 к b1.2). */
function sizesOf(v: string): string[] {
  return v.split(";").filter(Boolean);
}

type Units = Map<string, UnitView>;

function qtyText(units: Units, qty: number, unit: string): string {
  const u = units.get(unit);
  return u && u.plural_forms.length === 3 ? `${qty} ${plural(qty, u.plural_forms as [string, string, string])}` : `${qty} ${u?.name_short ?? unit}`;
}

/** «36 ×2» — размер в наличии; нет в наличии — серым и зачёркнуто (как на этикетке, ADR-0025). */
function sizeText(label: string | null, qty: number): string {
  return `${label ?? "б/р"}${qty > 1 ? ` ×${qty}` : ""}`;
}

/** Места: до трёх через запятую, дальше — «и ещё N» (ADR-0026 п. 2). */
/**
 * Размеры для фильтра: сетка от самого маленького до самого большого размера товаров магазина — с полуразмерами,
 * даже если таких товаров пока нет (замечание 11 к b1.3); порядок — как в сетке.
 */
function sizeChoices(seen: string[], scales: SizeScaleView[]): string[] {
  const all = scales.flatMap((sc) => {
    const labels = sc.values.map((v) => v.label);
    const at = labels.flatMap((l, i) => (seen.includes(l) ? [i] : []));
    // От самого маленького до самого большого размера магазина в этом ряду — со всеми полуразмерами между ними.
    return at.length ? labels.slice(Math.min(...at), Math.max(...at) + 1) : [];
  });
  return [...new Set([...all, ...seen.filter((z) => !all.includes(z))])];
}

export function placesText(places: string[]): string {
  if (places.length === 0) return "—";
  return places.length > 3 ? `${places.slice(0, 3).join(", ")} и ещё ${places.length - 3}` : places.join(", ");
}

function ProductCellView({ session, row }: { session: string; row: ProductRow }) {
  const [photo] = usePhotos(session, [row.photo_file_id]);
  return (
    <span className="uk-pc">
      <span className="uk-pc__thumb uk-prod-thumb" aria-hidden="true">
        {photo && <img src={photo} alt="" />}
      </span>
      <span className="uk-pc__text">
        <span className="uk-pc__name">{row.name}</span>
        <span className="uk-pc__art">{row.product_type}</span>
      </span>
    </span>
  );
}

export function Products({ env }: { env: StockEnv }) {
  const today = todayIso();
  const { filters, setFilters, search, setSearch, sort, setSort } = useListState<Filters>(LIST, () => DEFAULT);
  const [draft, setDraft] = useState<Filters>(filters);
  const [draftCount, setDraftCount] = useState<number | null>(null);
  const [panel, setPanel] = useState(false);
  const [q, setQ] = useState(search);
  const [data, setData] = useState<ProductList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const link = useLink();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [placeFor, setPlaceFor] = useState<string[] | null>(null);
  const [page, setPage] = useState(0);
  const [share, setShare] = useState(false);
  const [printing, setPrinting] = useState<ShareSettings | null>(null);
  const [units, setUnits] = useState<Units>(new Map());
  const [categories, setCategories] = useState<CategoryView[]>([]);
  const [scales, setScales] = useState<SizeScaleView[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierView[]>([]);
  // Товаров нет совсем (а не только по фильтру) — «Товаров пока нет» (ТЗ 8.6).
  const [none, setNone] = useState(false);
  const envRef = useRef(env);
  envRef.current = env;
  const session = env.session;
  const tableTop = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const [refs, sup] = await Promise.all([api.references(session), api.suppliers(session)]);
        if (!live) return;
        setUnits(new Map(refs.units.map((u) => [u.code, u])));
        setCategories(refs.categories);
        setScales(refs.size_scales);
        setSuppliers(sup);
      } catch (e) {
        errorText(envRef.current, e, "");
      }
    })();
    return () => {
      live = false;
    };
  }, [session]);

  useEffect(() => {
    const t = window.setTimeout(() => setQ(search), 300);
    return () => window.clearTimeout(t);
  }, [search]);

  // Скан штрихкода открывает карточку товара — общий сканер окна (Shell, ADR-0027 п. 6).

  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    // Поздний ответ на прежний запрос (например, на список без поиска) не затирает свежий.
    const my = ++loadSeq.current;
    setError(null);
    try {
      const d = await api.productList(session, toQuery(filters, q));
      setNone(d.count === 0 && (await api.productList(session, {})).count === 0);
      if (my !== loadSeq.current) return;
      setData(d);
      setSelected((s) => new Set(d.rows.filter((r) => s.has(r.product_id)).map((r) => r.product_id)));
      setPage(0);
    } catch (e) {
      if (my !== loadSeq.current) return;
      const t = errorText(envRef.current, e, "Не удалось загрузить товары");
      if (t) setError(t);
    }
  }, [session, filters, q]);

  useEffect(() => {
    void load();
  }, [load]);

  // «Показать N товаров»: число по фильтрам панели, пока их не применили.
  useEffect(() => {
    if (!panel || !pricesOk(draft)) return;
    let live = true;
    const t = window.setTimeout(() => {
      void api
        .productList(session, toQuery(draft, q))
        .then((d) => live && setDraftCount(d.count))
        .catch(() => live && setDraftCount(null));
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [panel, draft, session, q]);

  const openPanel = () => {
    if (!panel) {
      setDraft(filters);
      setDraftCount(data?.count ?? null);
    }
    setPanel(!panel);
  };

  const columns: Column<ProductRow>[] = useMemo(
    () => [
      { key: "name", title: "Товар", wrap: true, minWidth: 160, sortValue: (r) => r.name, render: (r) => <ProductCellView session={session} row={r} /> },
      { key: "article", hideBelow: 1050, title: "Артикул", sortValue: (r) => r.article, render: (r) => <span className="uk-prod-muted">{r.article}</span> },
      // «Пол» — в ⚙, по умолчанию выключен (замечание 309).
      { key: "gender", hideBelow: 1050, title: "Пол", sortValue: (r) => r.gender, render: (r) => GENDERS.find(([k]) => k === r.gender)?.[1] ?? "—" },
      { key: "season", hideBelow: 1050, title: "Сезон", sortValue: (r) => r.season, render: (r) => SEASONS.find(([k]) => k === r.season)?.[2] ?? r.season },
      {
        key: "sizes",
        hideBelow: 640,
        title: "Размеры в наличии",
        // Таблетки размеров — общая деталь ui-kit, в одну строку с «+N» (ответ 8 к b1.4). «В наличии» — только размеры
        // с остатком, без серых зачёркнутых (замечание 258); нет ни одного — «—».
        render: (r) => {
          const have = r.sizes.filter((z) => z.qty > 0);
          return have.length ? <SizePills sizes={have.map((z) => ({ label: sizeText(z.label, z.qty) }))} /> : "—";
        },
      },
      { key: "qty", title: "Остаток", sortValue: (r) => r.qty, render: (r) => <b>{r.qty}</b> },
      { key: "price", title: "Цена", sortValue: (r) => r.price, render: (r) => formatMoney(r.price) },
      { key: "place", hideBelow: 900, title: "Место", sortValue: (r) => r.places.join(","), render: (r) => placesText(r.places) },
    ],
    [session],
  );
  const defaultView = (): ListView => ({ order: columns.map((c) => c.key), hidden: ["place", "gender"], perPage: 50 });
  const [view, setView] = useState<ListView>(() => {
    const saved = prefs.listView(LIST);
    const all = defaultView();
    if (!saved) return all;
    const order = [...saved.order.filter((k) => all.order.includes(k)), ...all.order.filter((k) => !saved.order.includes(k))];
    // Новый столбец, выключенный по умолчанию, в сохранённом виде тоже выключен.
    return { order, hidden: [...saved.hidden.filter((k) => all.order.includes(k)), ...all.hidden.filter((k) => !saved.order.includes(k))], perPage: saved.perPage };
  });
  const saveView = (v: ListView | null) => {
    setView(v ?? defaultView());
    prefs.saveListView(LIST, v);
    setPage(0);
  };

  // Сортировка — по всему списку, а не по странице: тот же порядок в таблице, печати и Excel (замечание 99 к b1.6).
  const rows = sortRows(data?.rows ?? [], columns, sort);
  const pageRows = rows.slice(page * view.perPage, (page + 1) * view.perPage);
  const chosen = rows.filter((r) => selected.has(r.product_id));
  const name = (list: [string, string][], v: string) => list.find(([k]) => k === v)?.[1] ?? v;
  const categoryName = (v: string) => {
    const id = v.slice(2);
    if (v.startsWith("c:")) return categories.find((c) => c.id === id)?.name ?? "Категория";
    return categories.flatMap((c) => c.types).find((t) => t.id === id)?.name ?? "Тип";
  };
  const priceChip = () => {
    const from = parseMoney(filters.priceFrom);
    const to = parseMoney(filters.priceTo);
    return from !== null && to !== null ? `${formatMoney(from)} – ${formatMoney(to)}` : from !== null ? `от ${formatMoney(from)}` : `до ${formatMoney(to ?? 0)}`;
  };
  const chips = [
    ...(filters.stock ? [{ key: "stock", label: name(STOCK, filters.stock), onRemove: () => setFilters({ ...filters, stock: "" }) }] : []),
    ...(filters.category ? [{ key: "category", label: categoryName(filters.category), onRemove: () => setFilters({ ...filters, category: "" }) }] : []),
    ...(filters.gender ? [{ key: "gender", label: GENDERS.find(([k]) => k === filters.gender)?.[1] ?? "", onRemove: () => setFilters({ ...filters, gender: "" }) }] : []),
    ...(filters.season ? [{ key: "season", label: SEASONS.find(([k]) => k === filters.season)?.[1] ?? "", onRemove: () => setFilters({ ...filters, season: "" }) }] : []),
    ...(filters.size ? [{ key: "size", label: `${sizesOf(filters.size).length > 1 ? "Размеры" : "Размер"} ${sizesOf(filters.size).join(", ")}`, onRemove: () => setFilters({ ...filters, size: "" }) }] : []),
    ...(filters.supplier
      ? [{ key: "supplier", label: suppliers.find((s) => s.id === filters.supplier)?.name ?? "Поставщик", onRemove: () => setFilters({ ...filters, supplier: "" }) }]
      : []),
    ...(parseMoney(filters.priceFrom) !== null || parseMoney(filters.priceTo) !== null
      ? [{ key: "price", label: priceChip(), onRemove: () => setFilters({ ...filters, priceFrom: "", priceTo: "" }) }]
      : []),
    ...(filters.idle ? [{ key: "idle", label: `Без продаж ${name(IDLE, filters.idle)}`, onRemove: () => setFilters({ ...filters, idle: "" }) }] : []),
  ];
  const filtered = chips.length > 0 || q.trim() !== "";

  const unitsText = (list: { unit_code: string; qty: number }[]) => list.map((u) => qtyText(units, u.qty, u.unit_code)).join(" · ");
  const foundRest = data ? [unitsText(data.qty), `на ${formatMoney(data.amount)}`].filter(Boolean) : [];
  // Итоги выбранного и «Итого» листа — с сервера, при тех же фильтрах (ТЗ §12.2; замечание 227).
  const chosenTotals = useServerTotals(chosen.map((r) => r.product_id), (ids) => api.productTotals(session, toQuery(filters, q), ids), [filters, q]);
  const sheetTotals = chosen.length ? chosenTotals : data;
  const selectedLine = chosen.length
    ? [String(chosen.length), chosenTotals ? unitsText(chosenTotals.qty) : "", chosenTotals ? `на ${formatMoney(chosenTotals.amount)}` : ""].filter(Boolean)
    : null;

  // Лист для печати и Excel: видимые столбцы в порядке ⚙, выбранные строки или весь список.
  const shown = view.order.map((k) => columns.find((c) => c.key === k)).filter((c): c is Column<ProductRow> => Boolean(c) && !view.hidden.includes(c?.key ?? ""));
  const sheetRows = chosen.length ? chosen : rows;
  const cellText = (c: Column<ProductRow>, r: ProductRow): string =>
    c.key === "name"
      ? r.name
      : c.key === "article"
        ? r.article
        : c.key === "sizes"
          ? r.sizes
              .filter((z) => z.qty > 0)
              .map((z) => sizeText(z.label, z.qty))
              .join(" · ")
          : c.key === "qty"
            ? String(r.qty)
            : c.key === "price"
              ? formatMoney(r.price)
              : String(c.render(r) ?? "");
  const cellValue = (c: Column<ProductRow>, r: ProductRow): Cell => (c.key === "qty" ? r.qty : c.key === "price" ? r.price / 100 : cellText(c, r));
  const subtitle = chosen.length ? "Выбранные товары" : `Весь список · ${data?.count ?? 0} ${plural(data?.count ?? 0, FORMS)}${filters.stock ? ` · ${name(STOCK, filters.stock)}` : ""}`;

  const done = (s: ShareSettings) => {
    setShare(false);
    if (s.output !== "print" && s.file === "xlsx") {
      outputFile(s, s.fileName, buildXlsx("Товары", shown.map((c) => c.title), sheetRows.map((r) => shown.map((c) => cellValue(c, r))), `Товары · ${subtitle}`), XLSX_MIME);
      return;
    }
    // Печать и PDF — окно печати системы (PDF файлом — веха В8).
    setPrinting(s);
  };
  useEffect(() => {
    if (!printing) return;
    const t = window.setTimeout(() => {
      outputSheet(printing, sheetPaper(printing.format, printing.orientation, printing.margins), () => setPrinting(null), setError);
    }, 50);
    return () => window.clearTimeout(t);
  }, [printing]);

  // «Этикетки ›»: ничего не выбрано — пустой список; выбраны товары — по одной этикетке на размер в наличии (ADR-0026 п. 6).
  const openLabels = () => {
    setShare(false);
    const skus = chosen.flatMap((r) => r.sizes.filter((z) => z.qty > 0).map((z) => z.sku_id));
    window.location.hash = `${stockHref("labels")}?from=products${skus.length ? `&skus=${skus.join(",")}` : ""}`;
  };

  const sheet = (s: ShareSettings) => (
    <ShareSheet
      settings={s}
      storeName={env.me.store_name}
      storeLine=""
      title="Товары"
      subtitle={subtitle}
      head={shown.map((c) => c.title)}
      rows={sheetRows.map((r) => shown.map((c) => cellText(c, r)))}
      date={dmy(today)}
      stamp
      summary={`Итого: ${sheetRows.length} ${plural(sheetRows.length, FORMS)}${sheetTotals && unitsText(sheetTotals.qty) ? ` · ${unitsText(sheetTotals.qty)}` : ""}${sheetTotals ? ` · на ${formatMoney(sheetTotals.amount)}` : ""}`}
      sheetName="Товары"
    />
  );

  return (
    <ListScreen
      offline={link.offline}
      lead="Каталог товаров: характеристики, размеры, штрихкоды, цены и остатки по местам хранения"
      toolbar={{
        search: search,
        onSearch: setSearch,
        placeholder: "Поиск: название, артикул или скан штрихкода",
        filterCount: chips.length,
        filtersOpen: panel,
        onToggleFilters: openPanel,
        columns: <ColumnsMenu
            columns={view.order
              .map((k) => columns.find((c) => c.key === k))
              .filter((c): c is Column<ProductRow> => Boolean(c))
              .map((c) => ({ key: c.key, title: c.title, locked: c.key === "name" }))}
            order={view.order}
            hidden={view.hidden}
            perPage={view.perPage}
            onChange={(n) => saveView({ order: n.order, hidden: n.hidden, perPage: n.perPage ?? view.perPage })}
            onReset={() => saveView(null)}
          />,
        onShare: () => setShare(true),
        shareCount: chosen.length || undefined,
      }}
      filters={panel && (
        <FilterPanel
          onClose={openPanel}
          columns={4}
          onReset={() => setDraft(EMPTY)}
          canReset={filtersDiffer(draft, EMPTY)}
          onShow={() => {
            if (!pricesOk(draft)) return;
            setFilters(draft);
            setPanel(false);
          }}
          // Кнопка не меняется — ошибка у полей цены (замечание 81 к b1.6).
          showLabel={`Показать ${draftCount ?? data?.count ?? 0} ${plural(draftCount ?? data?.count ?? 0, FORMS)}`}
        >
          <Choice label="Наличие" all="Все" value={draft.stock} options={STOCK} onChange={(v) => setDraft({ ...draft, stock: v })} />
          <FilterField label="Категория">
            {(id) => (
              <SelectBox id={id} className="uk-fp__input" value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })}>
                <option value="">Все</option>
                {categories
                  .filter((c) => c.types.length > 0)
                  .map((c) => (
                    <optgroup key={c.id} label={c.name}>
                      <option value={`c:${c.id}`}>{c.name} — все</option>
                      {c.types.map((t) => (
                        <option key={t.id} value={`t:${t.id}`}>
                          {t.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
              </SelectBox>
            )}
          </FilterField>
          <Choice label="Пол" all="Все" value={draft.gender ?? ""} options={GENDERS} onChange={(v) => setDraft({ ...draft, gender: v })} />
          <Choice label="Сезон" all="Все" value={draft.season} options={SEASONS.map(([k, t]) => [k, t])} onChange={(v) => setDraft({ ...draft, season: v })} />
          <FilterField label="Размер">
            {() => (
              <div className="uk-prod-size-pick" role="group" aria-label="Размеры">
                {sizeChoices(data?.sizes ?? [], scales).map((z) => {
                  const on = sizesOf(draft.size).includes(z);
                  return (
                    <Pill
                      key={z}
                      selected={on}
                      onClick={() => setDraft({ ...draft, size: (on ? sizesOf(draft.size).filter((x) => x !== z) : [...sizesOf(draft.size), z]).join(";") })}
                    >
                      {z}
                    </Pill>
                  );
                })}
              </div>
            )}
          </FilterField>
          <Choice label="Поставщик" all="Все" value={draft.supplier} options={suppliers.map((s) => [s.id, s.name])} onChange={(v) => setDraft({ ...draft, supplier: v })} />
          <FilterField label="Цена, ₸">
            {(id) => (
              <div className="uk-fp__pair uk-fp__pair--row">
                {/* Общее числовое поле: ошибка — у того поля, где она есть (замечание 12 к b1.3). */}
                <NumberField id={id} className="uk-fp__input" rules={PRICE_RULES} placeholder="от" aria-label="Цена от" aria-invalid={rangeError(draft) ? true : undefined} value={draft.priceFrom} onChange={(v) => setDraft({ ...draft, priceFrom: v })} />
                <NumberField className="uk-fp__input" rules={PRICE_RULES} placeholder="до" aria-label="Цена до" aria-invalid={rangeError(draft) ? true : undefined} value={draft.priceTo} onChange={(v) => setDraft({ ...draft, priceTo: v })} />
                {/* Место под ошибку есть всегда — панель не раздвигается (замечание 208). */}
                <span className="uk-field__error uk-fp__pair-err" role={rangeError(draft) ? "alert" : undefined}>
                  {rangeError(draft) ?? ""}
                </span>
              </div>
            )}
          </FilterField>
          <Choice label="Без продаж" all="Все" value={draft.idle} options={IDLE} onChange={(v) => setDraft({ ...draft, idle: v })} />
        </FilterPanel>
      )}
      chips={chips}
      found={data && (
        <FoundLine
          filtered={filtered}
          count={`${data.count} ${plural(data.count, FORMS)}`}
          rest={foundRest}
          selected={selectedLine}
          // Этикетки выбранных — рядом с «Выбрано», а не только в «Поделиться» (замечание 100 к b1.6, ADR-0026 п. 6).
          actions={
            chosen.length > 0 && (
              <>
                {can(env, "stock.labels.print") && (
                  <Button variant="text" onClick={openLabels}>
                    Печать этикеток
                  </Button>
                )}
                {/* Место всем размерам выбранных товаров (ADR-0036 п. 7). */}
                {can(env, "stock.products.edit") && (
                  <Button variant="text" onClick={() => setPlaceFor(chosen.map((r) => r.product_id))}>
                    Указать место
                  </Button>
                )}
                <Button variant="text" onClick={() => setSelected(new Set())}>
                  Снять выбор
                </Button>
              </>
            )
          }
        />
      )}
      error={error}
      onRetry={() => void load()}
      loading={data === null}
      loadingLabel="Загрузка товаров"
      empty={rows.length === 0}
      filtered={!none}
      emptyText="Товаров пока нет — они появятся после первого прихода"
      onClear={filtered ? () => {
        setSearch("");
                      setQ("");
                      setFilters(EMPTY);
      } : undefined}
      after={
        <>
{placeFor && (
        <PlacePanel
          session={session}
          count={placeFor.length}
          onSave={async (loc) => {
            await api.setProductsLocation(session, placeFor, loc);
            setPlaceFor(null);
            setSelected(new Set());
            void load();
          }}
          onClose={() => setPlaceFor(null)}
        />
      )}
      {share && (
        <ShareDialog
          title="Товары"
          subtitle={subtitle}
          defaultFileName={`Товары_${dmy(today)}`}
          canExcel
          also={can(env, "stock.labels.print") ? [{ label: "Этикетки", icon: "tag", onClick: openLabels }] : undefined}
          preview={sheet}
          onDone={done}
          onClose={() => setShare(false)}
        />
      )}
      {printing &&
        <PrintArea className="uk-print-area--sheet">
            <style>{`@page { size: ${printing.format} ${printing.orientation}; margin: ${{ normal: "20mm", narrow: "10mm", binding: "20mm 10mm 20mm 30mm" }[printing.margins]}; }`}</style>
            {sheet(printing)}
          </PrintArea>}
        </>
      }
    >
      <div ref={tableTop}>
          <DataTable
            caption="Товары"
            sort={sort}
            onSortChange={setSort}
            columns={columns}
            rows={pageRows}
            rowKey={(r) => r.product_id}
            rowHref={(r) => stockHref("products", r.product_id)}
            rowLabel={(r) => r.name}
            selected={selected}
            onSelect={(s) => {
              // «Выбрать все» на странице не снимает выбор на других страницах.
              const others = [...selected].filter((id) => !pageRows.some((r) => r.product_id === id));
              setSelected(new Set([...others, ...s]));
            }}
            order={view.order}
            onReorder={(order) => saveView({ ...view, order })}
            hidden={view.hidden}
            minWidth={520}
            footer={
              <Pager
                page={page}
                pageSize={view.perPage}
                total={rows.length}
                unit={plural(rows.length, FORMS)}
                onPage={(p) => {
                  setPage(p);
                  tableTop.current?.scrollIntoView({ block: "start" });
                }}
              />
            }
          />
      </div>
    </ListScreen>
  );
}

/** «Указать место» у выбранных товаров: одно место — всем их размерам (ADR-0036 п. 7). */
function PlacePanel({ session, count, onSave, onClose }: { session: string; count: number; onSave: (loc: string | null) => Promise<void>; onClose: () => void }) {
  const [zones, setZones] = useState<ZoneView[] | null>(null);
  const [place, setPlace] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void api
      .locations(session)
      .then(setZones)
      .catch(() => setZones([]));
  }, [session]);
  const options = (zones ?? []).flatMap((z) => z.locations.filter((l) => !l.disabled).map((l): [string, string] => [l.id, l.code]));
  return (
    <FormPanel
      title="Указать место"
      subtitle={`Выбрано: ${count} ${plural(count, ["товар", "товара", "товаров"])} — место всем их размерам`}
      onClose={onClose}
      primary={{
        label: "Сохранить",
        disabled: busy || !place,
        onClick: () => {
          setBusy(true);
          setError(null);
          void onSave(place).catch((e: unknown) => {
            setError(e instanceof Error ? e.message : "Не удалось сохранить место");
            setBusy(false);
          });
        },
      }}
    >
      <PanelRow label="Место" required error={error}>
        {(id) => (zones === null ? <Skeleton /> : <PickList id={id} label="Место" value={place} options={options} onChange={setPlace} />)}
      </PanelRow>
    </FormPanel>
  );
}
