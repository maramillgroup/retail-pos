import { useEffect, useRef, useState, type ReactNode } from "react";
import { notFoundText } from "./codes";
import { Pill } from "./buttons";
import { tr } from "./i18n";

/**
 * Поиск товара в панелях документов (приход, списание, переоценка) — один и тот же (ADR-0031 п. 4, замечание 8 к
 * сборке b1.1): подсказки при вводе с 2 символов; точный артикул или штрихкод — первым; список до 8 строк с прокруткой
 * внутри и строкой «Ещё N — уточните поиск»; ↑↓ и Enter; Enter при одном точном совпадении выбирает сразу; код из
 * цифр (сканер в поле) — `onCode`.
 */
export function ProductSearch<T>({
  label,
  placeholder,
  search,
  exact,
  keyOf,
  onPick,
  onCode,
  renderRow,
  empty = tr("kit.nothing_found"),
  shown = 8,
  autoFocus = true,
}: {
  label: string;
  placeholder: string;
  search: (q: string) => Promise<T[]>;
  /** Точное совпадение с запросом (артикул или штрихкод) — первым и сразу по Enter. */
  exact: (item: T, q: string) => boolean;
  keyOf: (item: T) => string;
  /** `false` — выбран ещё не до конца (нужен размер): набранное и список остаются (замечание 1052). */
  onPick: (item: T) => unknown;
  onCode?: (code: string) => void;
  /** Содержимое строки; щелчок по строке — выбор, по кнопкам внутри — их действие (`done` — очистить поиск). */
  renderRow: (item: T, done: () => void) => ReactNode;
  empty?: string;
  /** Сколько строк видно без прокрутки. */
  shown?: number;
  autoFocus?: boolean;
}) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<T[] | null>(null);
  const [active, setActive] = useState(-1);
  const list = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const seq = useRef(0);
  const query = q.trim();

  useEffect(() => {
    if (query.length < 2) {
      setItems(null);
      return;
    }
    const my = ++seq.current;
    const t = window.setTimeout(() => {
      search(query)
        .then((r) => {
          // Поздний ответ на прежний запрос не затирает свежий.
          if (my !== seq.current) return;
          const first = r.filter((x) => exact(x, query));
          setItems([...first, ...r.filter((x) => !exact(x, query))]);
          setActive(-1);
        })
        .catch(() => my === seq.current && setItems([]));
    }, 250);
    return () => window.clearTimeout(t);
    // Поиск — по тексту запроса.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  // После выбора поле пустое и курсор в нём — следующий скан или поиск сразу (замечание 9 к b1.2).
  const done = () => {
    setQ("");
    setItems(null);
    input.current?.focus();
  };
  const pick = (item: T) => {
    if (onPick(item) === false) input.current?.focus();
    else done();
  };

  const enter = async () => {
    if (active >= 0 && items?.[active]) return pick(items[active]);
    if (onCode && /^\d{8,14}$/.test(query)) {
      setQ("");
      setItems(null);
      return onCode(query);
    }
    // Enter раньше ответа поиска — спросить сразу.
    const r = items ?? (query.length >= 2 ? await search(query).catch(() => [] as T[]) : []);
    const ex = r.filter((x) => exact(x, query));
    if (ex.length === 1) pick(ex[0]);
    else if (r.length === 1) pick(r[0]);
  };

  return (
    <div className="uk-ps" data-no-dirty>
      <input
        ref={input}
        type="search"
        className="uk-ps__input"
        aria-label={label}
        placeholder={placeholder}
        value={q}
        autoFocus={autoFocus}
        role="combobox"
        aria-expanded={Boolean(items && items.length)}
        aria-autocomplete="list"
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && items?.length) {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, items.length - 1));
          } else if (e.key === "ArrowUp" && items?.length) {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            void enter();
          }
        }}
      />
      {items && items.length === 0 && <span className="uk-sp__note">{notFoundText(query, empty)}</span>}
      {items && items.length > 0 && (
        <ul ref={list} className="uk-ps__list" role="listbox" aria-label={tr("kit.found_goods")} style={{ maxHeight: `${shown * 64}px` }}>
          {items.map((it, i) => (
            <li
              key={keyOf(it)}
              data-i={i}
              role="option"
              aria-selected={i === active}
              className="uk-ps__row"
              onClick={(e) => {
                if ((e.target as HTMLElement).closest("button, a, input")) return;
                pick(it);
              }}
            >
              {renderRow(it, done)}
            </li>
          ))}
        </ul>
      )}
      {items && items.length > shown && <span className="uk-sp__note">{tr("kit.more_menu")} {items.length - shown} {tr("kit.refine_search")}</span>}
    </div>
  );
}

/**
 * Строка найденного товара — одна во всех документах (приход, списание, переоценка; замечание 240): миниатюра,
 * название, «арт. · тип · на складе», размеры в наличии таблетками (если выбор размера сразу) и «›».
 */
export function ProductResult({
  name,
  meta,
  photo,
  note,
  actions,
  sizes,
}: {
  name: string;
  meta: string;
  /** Фото крупнее обычного — когда товары сравнивают на вид. */
  photo?: string | null;
  note?: string;
  /** Действия с этим товаром; без них строка — просто ссылка «›». */
  actions?: ReactNode;
  sizes?: { key: string; label: string; ariaLabel: string; onClick: () => void }[];
}) {
  return (
    <div className="uk-wo-result">
      <span className={actions ? "uk-wo-result__thumb uk-wo-result__thumb--big" : "uk-wo-result__thumb"} aria-hidden="true">
        {photo && <img src={photo} alt="" />}
      </span>
      <span className="uk-wo-result__text">
        <b>{name}</b>
        <small>{meta}</small>
        {note && <small className="uk-wo-result__note">{note}</small>}
        {sizes && sizes.length > 0 && (
          <span className="uk-wo-result__sizes">
            {sizes.map((z) => (
              <Pill key={z.key} aria-label={z.ariaLabel} onClick={z.onClick}>
                {z.label}
              </Pill>
            ))}
          </span>
        )}
      </span>
      {actions ? (
        <span className="uk-wo-result__actions">{actions}</span>
      ) : (
        <span className="uk-wo-result__go" aria-hidden="true">
          ›
        </span>
      )}
    </div>
  );
}
