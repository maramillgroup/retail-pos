import { isValidElement, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { confirmLeave } from "./leave";
import { useReorder } from "./reorder";
import { usePhone } from "./phone";
import { tr } from "./i18n";
import { NUMERIC_TITLE } from "./i18n/data";

export type Align = "left" | "right" | "center";

export interface Column<T> {
  key: string;
  title: string;
  /** Текст — влево, числа и суммы — вправо, статусы — по центру (8.4). */
  align?: Align;
  /** Перенос разрешён только длинным текстовым столбцам (8.4). */
  wrap?: boolean;
  /**
   * Первый столбец-ссылка обычным начертанием: дата в истории — одинаковая у строк с документом и без
   * (замечание 263).
   */
  plain?: boolean;
  /**
   * Столбец забирает всю свободную ширину, остальные — по содержимому и только растут: добавили или убрали строку —
   * столбцы не меняют ширину (замечания 108, 119). Обычно «Товар» в позициях документа.
   */
  flex?: boolean;
  /** Значение для сортировки; без него столбец не сортируется. */
  sortValue?: (row: T) => string | number;
  render: (row: T) => ReactNode;
  /** Ширина столбца, px (макеты: «Дата и время» 160). */
  width?: number;
  /** Наименьшая ширина переносимого столбца, px (макет ReceiptList: «Типы товаров» 160). */
  minWidth?: number;
  /**
   * Второстепенный столбец: таблица уже стольких px — он прячется сам, главные (№, товар, статус, количество, сумма,
   * действия) остаются видны без прокрутки (замечания 38, 39 к b1.2). В ⚙ его можно скрыть и насовсем.
   */
  hideBelow?: number;
  /** Переносимый столбец без «…» после двух строк: таблетки размеров переносятся целиком (замечание 10 к b1.3). */
  clamp?: boolean;
  /** На телефоне: `lead` — главное число строки, справа; `named` — с названием столбца, хотя это не число. */
  phone?: "lead" | "named";
}

/**
 * Выравнивание по §8.4 (замечание 3 к b1.4): цены, суммы, количества — вправо, статус — по центру; одинаково во всех
 * списках, документах и печати. Столбец может задать своё `align`.
 */
export function alignOfTitle(title: string): Align {
  if (title === tr("kit.status")) return "center";
  return NUMERIC_TITLE.test(title) ? "right" : "left";
}

function alignOf<T>(c: Column<T>): Align {
  return c.align ?? alignOfTitle(c.title);
}

export type SortDir = "asc" | "desc";
export interface SortState {
  key: string;
  dir: SortDir;
}

/** Клик по заголовку: ▲ → ▼ → по умолчанию (8.4). */
export function nextSort(current: SortState | null, key: string): SortState | null {
  if (!current || current.key !== key) return { key, dir: "asc" };
  return current.dir === "asc" ? { key, dir: "desc" } : null;
}

export function sortRows<T>(rows: T[], columns: Column<T>[], sort: SortState | null): T[] {
  if (!sort) return rows;
  const col = columns.find((c) => c.key === sort.key);
  if (!col?.sortValue) return rows;
  const get = col.sortValue;
  const sign = sort.dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = get(a);
    const y = get(b);
    if (typeof x === "number" && typeof y === "number") return (x - y) * sign;
    return String(x).localeCompare(String(y), "ru") * sign;
  });
}

/** Меньше этого «Товар» (столбец `flex`) не сжимается. */
const FLEX_MIN = 160;
/** Не хватает стольких точек и меньше — их уступает «Товар», а не появляется прокрутка (замечание 818). */
const SPARE = 24;

/**
 * Наименьшая ширина таблицы со столбцом `flex`: заданные ширины остальных и место для «Товара». Окно уже —
 * таблица прокручивается вбок, название остаётся видно (замечание 378). `pad` — отступы ячейки слева и справа:
 * ширины столбцов заданы без них, в узком окне отступы меньше.
 */
export function flexTableMin<T>(cols: Column<T>[], select: boolean, chevron: boolean, pad = 24): number {
  const own = cols.reduce((n, c) => n + (c.flex ? (c.minWidth ?? FLEX_MIN) : (c.width ?? 120)) + pad, 0);
  return own + (select ? 44 : 0) + (chevron ? 56 + 20 + pad / 2 : 0);
}

export interface DataTableProps<T> {
  caption: string;
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  sort?: SortState | null;
  onSortChange?: (s: SortState | null) => void;
  /** Вся строка — ссылка; в конце «›». `null` — эта строка не ссылка (событие без документа). */
  rowHref?: (row: T) => string | null;
  /** Вся строка — действие на экране (окно позиции); в конце «›». */
  onRowClick?: (row: T) => void;
  /** Строка что-то открывает — иначе «›» у неё нет, нажатие остаётся (уведомление без объекта, замечание 398). */
  rowOpens?: (row: T) => boolean;
  /** Подпись ссылки строки для чтения с экрана: «Приход № 13». */
  rowLabel?: (row: T) => string;
  selected?: Set<string>;
  onSelect?: (keys: Set<string>) => void;
  hidden?: string[];
  order?: string[];
  minWidth?: number;
  /** Под таблицей внутри карточки: страницы (макет Pager). */
  footer?: ReactNode;
  /** Подсветка строки: `error` — строка с ошибкой (макет ImportExcel), `active` — строка в превью (этикетки). */
  rowTone?: (row: T) => "error" | "warn" | "active" | undefined;
  /** Строки уже отсортированы сервером по `sort`; иначе таблица сортирует сама (и при запомненной `sort`). */
  serverSort?: boolean;
  /** Столбцы перетаскиваются за шапку (замечание 21 к b1.2); первый столбец — на месте. */
  onReorder?: (order: string[]) => void;
}

/**
 * Таблица (макеты списков и документов): шапка 13 px, строки 14 px; флажки выбора; вся строка
 * нажимается (ссылка или действие), в конце «›»; порядок и скрытие столбцов — по ⚙.
 */
export function DataTable<T>(props: DataTableProps<T>) {
  return usePhone() ? <PhoneTable {...props} /> : <WideTable {...props} />;
}

/** Нечего показать — подписи тоже нет. */
const blank = (v: ReactNode): boolean =>
  v === null || v === undefined || v === false || v === "" || v === "—" || (isValidElement<{ children?: ReactNode }>(v) && typeof v.type === "string" && blank(v.props.children));

/**
 * Та же таблица на телефоне: запись — строка в несколько рядов. Слева первый столбец, справа последняя сумма или
 * количество и статус, остальное — ниже; у чисел — название столбца.
 */
function PhoneTable<T>({ caption, columns, rows, rowKey, sort, rowHref, onRowClick, rowLabel, selected, onSelect, hidden, order, footer, rowTone, serverSort }: DataTableProps<T>) {
  const shown = serverSort ? rows : sortRows(rows, columns, sort ?? null);
  const all = order ? order.flatMap((k) => columns.filter((c) => c.key === k)) : columns;
  const [main, ...rest] = all.filter((c) => !hidden?.includes(c.key));
  if (!main) return null;
  const value = rest.find((c) => c.phone === "lead") ?? rest.filter((c) => alignOf(c) === "right").at(-1);
  const status = rest.find((c) => alignOf(c) === "center");
  // Кнопка строки («Убрать») — столбец без названия: справа.
  const act = rest.find((c) => c !== value && c !== status && c.title === "" && alignOf(c) !== "right");
  const more = rest.filter((c) => c !== value && c !== status && c !== act);
  const toggle = (k: string) => {
    const next = new Set(selected);
    if (!next.delete(k)) next.add(k);
    onSelect?.(next);
  };
  return (
    <div className="uk-ptable">
      <ul aria-label={caption}>
        {shown.map((r) => {
          const k = rowKey(r);
          const href = rowHref?.(r) ?? null;
          const label = rowLabel?.(r);
          const name = main.render(r);
          const side = value?.render(r);
          const mark = status?.render(r);
          const action = act?.render(r);
          const facts = more.map((c) => ({ c, v: c.render(r) })).filter((f) => !blank(f.v));
          return (
            <li key={k} className="uk-prow" data-tone={rowTone?.(r)} data-selected={selected?.has(k) || undefined}>
              {selected && <input type="checkbox" aria-label={tr("kit.select_row")} checked={selected.has(k)} onChange={() => toggle(k)} />}
              <div className="uk-prow__name">
                {href ? (
                  <a className="uk-rowlink" href={href} aria-label={label}>
                    {name}
                  </a>
                ) : onRowClick ? (
                  <button type="button" className="uk-rowlink" aria-label={label} onClick={() => onRowClick(r)}>
                    {name}
                  </button>
                ) : (
                  name
                )}
              </div>
              {!blank(side) && <div className="uk-prow__value">
                  {side}
                  {/* Число без знака валюты само за себя не говорит — под ним название столбца (замечание 1134). */}
                  {value?.title && /^[−-]?\d+$/.test(String(side)) && <small>{value.title}</small>}
                </div>}
              {facts.length > 0 && (
                <div className="uk-prow__facts">
                  {facts.map(({ c, v }) => (
                    <span key={c.key}>
                      {(alignOf(c) === "right" || c.phone === "named") && c.title && <i>{c.title} </i>}
                      {v}
                    </span>
                  ))}
                </div>
              )}
              {!blank(mark) && <div className="uk-prow__mark">{mark}</div>}
              {!blank(action) && <div className="uk-prow__act">{action}</div>}
            </li>
          );
        })}
      </ul>
      {footer}
    </div>
  );
}

function WideTable<T>({
  caption,
  columns,
  rows,
  rowKey,
  sort: controlledSort,
  onSortChange,
  rowHref,
  onRowClick,
  rowOpens,
  rowLabel,
  selected,
  onSelect,
  hidden,
  order,
  minWidth,
  footer,
  rowTone,
  serverSort = false,
  onReorder,
}: DataTableProps<T>) {
  const [localSort, setLocalSort] = useState<SortState | null>(null);
  // Таблица шире карточки: видимая полоса прокрутки и тень «есть ещё справа» (замечание 13 к сборке b1.1).
  const wrap = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const [boxWidth, setBoxWidth] = useState(0);
  // В карточке документа поля ячеек входят в ширину столбца (look.css) — второй раз их не прибавлять, иначе таблица
  // шире окна без причины (замечания 164, 165).
  const [padInside, setPadInside] = useState(false);
  const check = () => {
    const w = wrap.current;
    if (!w) return;
    setMore(w.scrollLeft + w.clientWidth < w.scrollWidth - 2);
    setBoxWidth(w.clientWidth);
    setPadInside(w.closest(".uk-ds") !== null);
  };
  useEffect(() => {
    check();
    if (typeof ResizeObserver === "undefined" || !wrap.current) return;
    const ro = new ResizeObserver(check);
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, []);
  // Строки и столбцы поменялись — ширина таблицы тоже.
  useEffect(check, [rows, hidden, order]);
  const sort = onSortChange ? (controlledSort ?? null) : localSort;
  const setSort = onSortChange ?? setLocalSort;
  const shown = useMemo(() => (serverSort ? rows : sortRows(rows, columns, sort)), [rows, columns, sort, serverSort]);
  const ordered = order ? order.map((k) => columns.find((c) => c.key === k)).filter((c): c is Column<T> => Boolean(c)) : columns;
  // Длинный текст — не больше двух строк, дальше «…» (замечание 39 к b1.2).
  const cell = (c: Column<T>, r: T) => (c.wrap && c.clamp !== false ? <span className="uk-clamp2">{c.render(r)}</span> : c.render(r));
  const allKeys = (order ?? columns.map((c) => c.key)).filter((k) => columns.some((c) => c.key === k));
  const reorder = useReorder(
    (from, to) => {
      if (!onReorder) return;
      const next = allKeys.filter((k) => k !== from);
      next.splice(next.indexOf(to) + (allKeys.indexOf(from) < allKeys.indexOf(to) ? 1 : 0), 0, from);
      onReorder(next);
    },
    (k) => k !== allKeys[0],
  );
  // Таблица всё равно шире окна (длинные значения, крупный масштаб, полное меню на ~1330 px) — прячется следующий
  // второстепенный столбец, начиная с самого «широкого» порога, пока главные и «›» не поместятся (замечания 164,
  // 165, 188, 261). Ширина окна поменялась — заново.
  const [overHidden, setOverHidden] = useState<{ box: number; keys: string[] }>({ box: 0, keys: [] });
  const over = overHidden.box === boxWidth ? overHidden.keys : [];
  const narrowHidden = (c: Column<T>) => Boolean(c.hideBelow && boxWidth > 0 && (boxWidth < c.hideBelow || over.includes(c.key)));
  const cols = ordered.filter((c) => !hidden?.includes(c.key) && !narrowHidden(c));
  // Спрятанные по ширине столбцы уменьшают ширину таблицы, но не отменяют её: оставшиеся не сжимаются, а таблица
  // прокручивается вбок с закреплённым первым столбцом — как в документе (замечание 30 к b1.3: «Цена» за краем на 640).
  const autoHiddenWidth = ordered.filter((c) => !hidden?.includes(c.key) && narrowHidden(c)).reduce((n, c) => n + (c.width ?? 120), 0);
  const hasFlex = cols.some((c) => c.flex);
  const wanted = Math.max(minWidth ? minWidth - autoHiddenWidth : 0, hasFlex ? flexTableMin(cols, selected !== undefined, Boolean(rowHref || onRowClick), padInside ? 0 : boxWidth > 0 && boxWidth <= 820 ? 16 : 24) : 0);
  const tableMin = hasFlex && boxWidth > 0 && wanted > boxWidth && wanted - boxWidth <= SPARE ? 0 : wanted;
  // Ширины столбцов не «скачут» от сортировки и поиска: столбец без переноса только растёт до самой широкой
  // показанной строки; сбрасывается при смене столбцов и ширины окна (замечания 108, 119 к b1.6).
  const grown = useRef<{ layout: string; w: Record<string, number> }>({ layout: "", w: {} });
  const [, setGrownTick] = useState(0);
  const layoutKey = `${cols.map((c) => c.key).join(",")}|${boxWidth}`;
  if (grown.current.layout !== layoutKey) grown.current = { layout: layoutKey, w: {} };
  useLayoutEffect(() => {
    const head = wrap.current?.querySelectorAll<HTMLElement>("thead th[data-col]");
    if (!head) return;
    let changed = false;
    head.forEach((th) => {
      const key = th.dataset.col ?? "";
      const cs = getComputedStyle(th);
      // `offsetWidth` — без масштаба окна: с размером от getBoundingClientRect при 115 % столбцы росли на 15 % с каждой
      // сортировкой. Полпикселя — на его округление вверх.
      const w = th.offsetWidth - 0.5 - parseFloat(cs.paddingLeft || "0") - parseFloat(cs.paddingRight || "0");
      // Вниз: растянутая по окну ширина с округлением вверх делала таблицу шире окна на 1–2 px (аудит b1.7).
      if (w > (grown.current.w[key] ?? 0) + 1) {
        grown.current.w[key] = Math.floor(w);
        changed = true;
      }
    });
    if (changed) setGrownTick((n) => n + 1);
  }, [shown, layoutKey]);
  useLayoutEffect(() => {
    const w = wrap.current;
    if (!w || boxWidth === 0) return;
    // Тесно и тогда, когда «Товару» (столбец `flex`) осталось меньше 160 px.
    const flexTh = w.querySelector<HTMLElement>("thead th[data-flex]");
    const tight = w.scrollWidth > w.clientWidth + 1 || (flexTh !== null && flexTh.offsetWidth < 160);
    if (!tight) return;
    const next = cols.filter((c) => c.hideBelow && !over.includes(c.key)).sort((a, b) => (b.hideBelow ?? 0) - (a.hideBelow ?? 0))[0];
    if (next) setOverHidden({ box: boxWidth, keys: [...over, next.key] });
  });
  // Спрятали столбец или сменились строки — «›» остаётся, только если справа правда есть ещё (замечание 394).
  useLayoutEffect(() => {
    const w = wrap.current;
    if (w) setMore(w.scrollLeft + w.clientWidth < w.scrollWidth - 2);
  });
  const clickable = Boolean(rowHref || onRowClick);
  const keys = shown.map(rowKey);
  const all = selected !== undefined && keys.length > 0 && keys.every((k) => selected.has(k));
  const some = selected !== undefined && keys.some((k) => selected.has(k));
  const toggle = (k: string) => {
    if (!selected || !onSelect) return;
    const next = new Set(selected);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    onSelect(next);
  };

  return (
    <div className="uk-table-shell" data-more-right={more ? "true" : undefined}>
    <div className="uk-table-wrap" ref={wrap} onScroll={check}>
      {/* Столбцы спрятаны по ширине — таблица не шире окна (без «Статуса» за краем). */}
      {/* Со столбцом `flex` ширины заданы и не зависят от строк: добавили или убрали строку — столбцы на месте
          (замечания 108, 119). */}
      <table className="uk-table" data-fixed={hasFlex || undefined} style={tableMin ? { minWidth: tableMin } : undefined}>
        <caption className="uk-visually-hidden">{caption}</caption>
        <thead>
          <tr>
            {selected && (
              <th scope="col" className="uk-table__sel">
                <input
                  type="checkbox"
                  aria-label={tr("kit.select_page")}
                  checked={all}
                  ref={(el) => {
                    if (el) el.indeterminate = some && !all;
                  }}
                  onChange={() => onSelect?.(some ? new Set() : new Set(keys))}
                />
              </th>
            )}
            {cols.map((c) => {
              const active = sort?.key === c.key;
              const ariaSort = active ? (sort?.dir === "asc" ? "ascending" : "descending") : undefined;
              return (
                <th
                  key={c.key}
                  data-align={alignOf(c)}
                  aria-sort={ariaSort}
                  scope="col"
                  style={
                    c.width
                      ? { width: c.width }
                      : hasFlex && !c.flex
                        ? { width: 120 }
                        : grown.current.w[c.key]
                          ? { minWidth: grown.current.w[c.key] }
                          : undefined
                  }
                  data-col={c.width || c.wrap || c.flex ? undefined : c.key}
                  data-flex={c.flex || undefined}
                  data-reorder={onReorder && c.key !== allKeys[0] ? c.key : undefined}
                  data-drag={reorder.drag === c.key ? "true" : reorder.over === c.key ? "over" : undefined}
                  onPointerDown={onReorder && c.key !== allKeys[0] ? reorder.start(c.key) : undefined}
                >
                  {c.sortValue ? (
                    <button type="button" className="uk-sort" onClick={() => setSort(nextSort(sort, c.key))}>
                      {c.title}
                      <span aria-hidden="true">{active ? (sort?.dir === "asc" ? "▲" : "▼") : ""}</span>
                    </button>
                  ) : (
                    c.title
                  )}
                </th>
              );
            })}
            {clickable && <th scope="col" className="uk-table__chev" aria-label={tr("kit.open")} />}
          </tr>
        </thead>
        <tbody
          // ↑ ↓ — по строкам списка, Enter — открыть строку (ТЗ 8.8): фокус переходит между ссылками строк.
          onKeyDown={(e) => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            const t = e.target as Element;
            if (!t.classList.contains("uk-rowlink")) return;
            const links = [...e.currentTarget.querySelectorAll<HTMLElement>(".uk-rowlink")];
            const next = links[links.indexOf(t as HTMLElement) + (e.key === "ArrowDown" ? 1 : -1)];
            if (next) {
              e.preventDefault();
              next.focus();
              next.scrollIntoView?.({ block: "nearest" });
            }
          }}
        >
          {shown.map((r) => {
            const k = rowKey(r);
            const on = selected?.has(k) ?? false;
            const href = rowHref ? rowHref(r) : null;
            const link = Boolean(href || onRowClick);
            return (
              <tr
                key={k}
                className={link ? "uk-row" : undefined}
                data-selected={on ? "true" : undefined}
                data-tone={rowTone?.(r)}
                // Вся строка — ссылка: щелчок по любой ячейке, кроме выбора, кнопок и полей внутри строки.
                onClick={
                  link
                    ? (e) => {
                        const t = e.target as Element;
                        if (t.closest("a, button, input, select, textarea, label, .uk-table__sel")) return;
                        if (window.getSelection()?.toString()) return;
                        if (href) confirmLeave(() => (window.location.hash = href.replace(/^.*#/, "")));
                        else onRowClick?.(r);
                      }
                    : undefined
                }
              >
                {selected && (
                  <td className="uk-table__sel">
                    <input type="checkbox" aria-label={tr("kit.select_row")} checked={on} onChange={() => toggle(k)} />
                  </td>
                )}
                {cols.map((c, i) => (
                  <td key={c.key} data-align={alignOf(c)} data-wrap={c.wrap ? "true" : undefined} style={c.minWidth ? { minWidth: c.minWidth } : undefined}>
                    {i === 0 && href ? (
                      <a className={c.plain ? "uk-rowlink uk-rowlink--plain" : "uk-rowlink"} href={href} aria-label={rowLabel?.(r)}>
                        {cell(c, r)}
                      </a>
                    ) : i === 0 && onRowClick ? (
                      <button type="button" className={c.plain ? "uk-rowlink uk-rowlink--plain" : "uk-rowlink"} aria-label={rowLabel?.(r)} onClick={() => onRowClick(r)}>
                        {cell(c, r)}
                      </button>
                    ) : (
                      cell(c, r)
                    )}
                  </td>
                ))}
                {clickable && (
                  <td className="uk-table__chev" aria-hidden="true">
                    {link && (rowOpens?.(r) ?? true) ? "›" : ""}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {footer}
    </div>
    {/* Таблица шире окна — видно, что справа есть ещё: затухание и кнопка «›», она листает вправо (замечание 98). */}
    {more && (
      <button
        type="button"
        className="uk-table-more"
        aria-label={tr("kit.scroll_right")}
        tabIndex={-1}
        onClick={() => wrap.current?.scrollBy({ left: Math.max(120, (wrap.current?.clientWidth ?? 0) * 0.7), behavior: "smooth" })}
      >
        ›
      </button>
    )}
    </div>
  );
}

/** «1–50 из 248 приходов ‹ ›» — только если записей больше страницы (макет Pager). */
export function Pager({
  page,
  pageSize,
  total,
  unit,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  /** «приходов»; без него — только числа. */
  unit?: string;
  onPage: (p: number) => void;
}) {
  if (total <= pageSize) return null;
  const from = page * pageSize + 1;
  const to = Math.min(total, (page + 1) * pageSize);
  const last = Math.ceil(total / pageSize) - 1;
  return (
    <nav className="uk-pager" aria-label={tr("kit.pages")}>
      <span>
        {from}–{to} {tr("kit.of")} {total.toLocaleString("ru-RU")}
        {unit ? ` ${unit}` : ""}
      </span>
      <span className="uk-pager__btns">
        <button type="button" className="uk-pager__btn" aria-label={tr("kit.prev")} disabled={page === 0} onClick={() => onPage(page - 1)}>
          ‹
        </button>
        <button type="button" className="uk-pager__btn" aria-label={tr("kit.next")} disabled={page >= last} onClick={() => onPage(page + 1)}>
          ›
        </button>
      </span>
    </nav>
  );
}
