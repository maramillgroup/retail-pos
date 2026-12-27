import { FilterField, NumberField, formatMoney, numberError, parseMoney, type NumberRules } from "@retail/ui-kit";
import type { CategoryView, ProductFilter, SizeScaleView, SupplierView } from "../../../api/client";
import { valuesOf, type FilterDef, type Option } from "../../../app/filters";
import { tr } from "../../../i18n";
import { GENDERS, SEASONS } from "../kinds";

/** Фильтры «Товаров» — одни на компьютере и на телефоне (ADR-0102). */

const STOCK: [string, string][] = [
  ["in", tr("products.in_stock")],
  ["low", tr("products.running_out")],
  ["out", tr("products.out_of_stock")],
];
const IDLE: [string, string][] = [
  ["30", tr("products.idle_30")],
  ["60", tr("products.idle_60")],
  ["90", tr("products.idle_90")],
];

export interface ProductFilters {
  stock: string;
  /** `c:<id>` — категория со всеми типами, `t:<id>` — тип (ADR-0026 п. 1); несколько — через «;». */
  category: string;
  season: string;
  /** Пол (замечание 309). */
  gender: string;
  size: string;
  supplier: string;
  priceFrom: string;
  priceTo: string;
  idle: string;
}

export const NO_PRODUCT_FILTERS: ProductFilters = { stock: "", category: "", season: "", gender: "", size: "", supplier: "", priceFrom: "", priceTo: "", idle: "" };

/** Категории и типы хранятся вместе; серверу — отдельно. */
const idsOf = (v: string, kind: "c:" | "t:") =>
  valuesOf(v)
    .filter((x) => x.startsWith(kind))
    .map((x) => x.slice(2))
    .join(";") || null;

export function productQuery(f: ProductFilters, q: string): Partial<ProductFilter> {
  return {
    q: q.trim() || null,
    stock: f.stock || null,
    category_id: idsOf(f.category, "c:"),
    type_id: idsOf(f.category, "t:"),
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
function rangeError(f: ProductFilters): string | null {
  const e = priceError(f);
  return e === tr("products.check_price") ? null : e;
}

/** Ошибка цены «от — до»: не число или «от» больше «до» (замечание 49 к b1.2); иначе пусто. */
function priceError(f: ProductFilters): string | null {
  if ([f.priceFrom, f.priceTo].some((t) => numberError(t, PRICE_RULES))) return tr("products.check_price");
  const from = parseMoney(f.priceFrom);
  const to = parseMoney(f.priceTo);
  return from !== null && to !== null && from > to ? tr("products.price_from_over_to") : null;
}

export function pricesOk(f: ProductFilters): boolean {
  return priceError(f) === null;
}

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

/** «от 5 000 ₸», «5 000 ₸ – 9 000 ₸». */
const priceText = (f: ProductFilters) => {
  const from = parseMoney(f.priceFrom);
  const to = parseMoney(f.priceTo);
  if (from === null && to === null) return "";
  return from !== null && to !== null ? `${formatMoney(from)} – ${formatMoney(to)}` : from !== null ? tr("products.from_value", { from: formatMoney(from) }) : tr("products.to_value", { to: formatMoney(to ?? 0) });
};

/** Поля панели «Фильтры»; `sizes` — размеры товаров магазина. */
export function productFilters({ categories, sizes, scales, suppliers }: { categories: CategoryView[]; sizes: string[]; scales: SizeScaleView[]; suppliers: Pick<SupplierView, "id" | "name">[] }): FilterDef<ProductFilters>[] {
  return [
    { key: "stock", label: tr("products.availability"), at: "status", type: "many", options: STOCK },
    { key: "idle", label: tr("products.no_sales"), at: "status", type: "one", options: IDLE, chip: (idle) => tr("products.no_sales_for", { idle }) },
    {
      key: "category",
      label: tr("common.category"),
      at: "goods",
      type: "many",
      options: categories
        .filter((c) => c.types.length > 0)
        .flatMap((c) => [[`c:${c.id}`, `${c.name} ${tr("products.dash_all")}`, c.name], ...c.types.map((t): Option => [`t:${t.id}`, t.name, c.name])] as Option[]),
      chip: (text) => text.replaceAll(` ${tr("products.dash_all")}`, ""),
    },
    { key: "gender", label: tr("common.gender"), at: "goods", type: "many", options: GENDERS },
    { key: "season", label: tr("common.season"), at: "goods", type: "many", options: SEASONS },
    { key: "size", label: tr("kit.size"), at: "goods", type: "sizes", options: sizeChoices(sizes, scales).map((z) => [z, z]) },
    { key: "supplier", label: tr("common.supplier"), at: "who", type: "many", options: suppliers.map((x) => [x.id, x.name]) },
    {
      key: "priceFrom",
      label: tr("products.price_tenge"),
      at: "money",
      type: "own",
      text: priceText,
      none: { priceFrom: "", priceTo: "" },
      render: (f, change) => (
        <FilterField label={tr("products.price_tenge")}>
          {(id) => (
            <div className="uk-fp__pair uk-fp__pair--row">
              {/* Общее числовое поле: ошибка — у того поля, где она есть (замечание 12 к b1.3). */}
              <NumberField id={id} className="uk-fp__input" rules={PRICE_RULES} placeholder={tr("common.from")} aria-label={tr("products.price_from")} aria-invalid={rangeError(f) ? true : undefined} value={f.priceFrom} onChange={(v) => change({ priceFrom: v })} />
              <NumberField className="uk-fp__input" rules={PRICE_RULES} placeholder={tr("common.to_time")} aria-label={tr("products.price_to")} aria-invalid={rangeError(f) ? true : undefined} value={f.priceTo} onChange={(v) => change({ priceTo: v })} />
              {/* Место под ошибку есть всегда — панель не раздвигается (замечание 208). */}
              <span className="uk-field__error uk-fp__pair-err" role={rangeError(f) ? "alert" : undefined}>
                {rangeError(f) ?? ""}
              </span>
            </div>
          )}
        </FilterField>
      ),
    },
  ];
}
