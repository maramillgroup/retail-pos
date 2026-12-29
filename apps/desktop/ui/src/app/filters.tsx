import { Fragment, useEffect, useState, type ReactNode } from "react";
import { FilterField, FilterPanel, GroupPick, groupsText, type OptionGroup, PeriodPick, PickList, Pill, filtersDiffer, periodText, plural, todayIso, usePhone } from "@retail/ui-kit";
import { tr } from "../i18n";

/**
 * Фильтры списков — одна система (ADR-0102). Экран перечисляет свои поля, а порядок, вид, шапка панели, таблетки и
 * число найденного одни на все списки. Пустая строка — фильтра нет; несколько значений — через «;».
 */

/** Место поля в панели: период, статус, вид, товар, кто, где, деньги — в этом порядке во всех списках. */
const ORDER = ["period", "status", "kind", "goods", "who", "where", "money"] as const;
type Place = (typeof ORDER)[number];

/** Все фильтры списка — строки. */
type Texts<F> = { [K in keyof F]: string };
export type Option = [string, string] | [string, string, string];

interface Common<F> {
  key: keyof F & string;
  label: string;
  at: Place;
  /** Подпись таблетки: «Зона А» вместо «А». */
  chip?: (text: string) => string;
}
interface PeriodDef<F> extends Common<F> {
  type: "period";
  /** Можно выбрать будущие дни. */
  future?: boolean;
}
interface ListDef<F> extends Common<F> {
  /** `one` — одно значение, `many` — сколько угодно, `sizes` — плитками, сколько угодно. */
  type: "one" | "many" | "sizes";
  options: Option[];
  /** Подпись «ничего не выбрано» вместо «Все»: у табеля — текущий месяц. */
  empty?: string;
}
/** Варианты группами: «Тип операции» в «Истории». */
interface GroupsDef<F> extends Common<F> {
  type: "groups";
  groups: OptionGroup[];
}
interface OwnDef<F> extends Common<F> {
  /** Своё поле: цена «от — до»; без `render` — фильтр из ссылки, который виден только таблеткой. */
  type: "own";
  render?: (draft: F, change: (part: Partial<F>) => void) => ReactNode;
  /** Текст таблетки; пусто — фильтра нет. */
  text: (f: F) => string;
  /** Что занимает поле, когда фильтра нет. */
  none: Partial<F>;
}
export type FilterDef<F> = PeriodDef<F> | ListDef<F> | GroupsDef<F> | OwnDef<F>;

export const valuesOf = (v: string): string[] => v.split(";").filter(Boolean);

/** Выбранное словами: до двух названий, дальше — «Поставщик: 3». */
function chosenText<F>(def: ListDef<F>, value: string): string {
  const values = def.type === "one" ? [value] : valuesOf(value);
  const names = values.map((v) => def.options.find(([k]) => k === v)?.[1] ?? (def.type === "sizes" ? v : def.label));
  if (def.type === "sizes") return `${names.length > 1 ? tr("common.sizes") : def.label} ${names.join(", ")}`;
  return names.length > 2 ? `${def.label}: ${names.length}` : [...new Set(names)].join(", ");
}

/** Таблетки выбранных фильтров — в том же порядке, что и поля. */
export function filterTexts<F extends Texts<F>>(defs: FilterDef<F>[], f: F): { key: keyof F & string; label: string; none: Partial<F> }[] {
  return inOrder(defs).flatMap((d) => {
    const empty = { [d.key]: "" } as Partial<F>;
    if (d.type === "own") {
      const label = d.text(f);
      return label ? [{ key: d.key, label, none: d.none }] : [];
    }
    if (!f[d.key]) return [];
    if (d.type === "period") return [{ key: d.key, label: (d.chip ?? String)(periodText(f[d.key])), none: empty }];
    if (d.type === "groups") return [{ key: d.key, label: groupsText(d.groups, f[d.key]) || d.label, none: empty }];
    const text = chosenText(d, f[d.key]);
    return [{ key: d.key, label: d.chip && valuesOf(f[d.key]).length <= 2 ? d.chip(text) : text, none: empty }];
  });
}

const inOrder = <F,>(defs: FilterDef<F>[]) => [...defs].sort((a, b) => ORDER.indexOf(a.at) - ORDER.indexOf(b.at));

export function useFilters<F extends Texts<F>>({
  defs,
  filters,
  setFilters,
  clear,
  none,
  forms,
  showForms = forms,
  count,
  countOf,
  valid = () => true,
  columns,
}: {
  defs: FilterDef<F>[];
  filters: F;
  setFilters: (f: F) => void;
  /** Снять все фильтры — `clearFilters` списка. */
  clear: () => void;
  /** Без фильтров: все значения пусты. */
  none: F;
  /** «товар / товара / товаров». */
  forms: [string, string, string];
  /** «Показать 1 переоценку» — если винительный падеж другой. */
  showForms?: [string, string, string];
  /** Сколько строк в списке сейчас; ещё не загружен — пусто. */
  count: number | null;
  /** Сколько найдётся с ещё не применёнными фильтрами. */
  countOf: (draft: F) => Promise<number> | number;
  /** Поля заполнены без ошибок: цена «от» не больше «до». */
  valid?: (draft: F) => boolean;
  columns?: 3 | 4;
}) {
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(filters);
  const [found, setFound] = useState<number | null>(null);
  // Окно фильтров показывает то, что применено: снятие таблетки меняет и его (замечание 381).
  useEffect(() => setDraft(filters), [filters]);
  const ask = JSON.stringify(draft);
  useEffect(() => {
    if (!open || !valid(draft)) return;
    let live = true;
    const t = window.setTimeout(() => {
      void Promise.resolve(countOf(draft))
        .then((n) => live && setFound(n))
        .catch(() => live && setFound(null));
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // Считать заново — когда поменяли фильтры или сам список (`count`): поиск, новая строка.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ask, count]);

  const toggle = () => {
    if (!open) {
      setDraft(filters);
      setFound(count);
    }
    setOpen(!open);
  };
  const change = (part: Partial<F>) => setDraft((d) => ({ ...d, ...part }));
  const set = (key: keyof F & string, v: string) => change({ [key]: v } as Partial<F>);
  const chips = filterTexts(defs, filters).map(({ key, label, none: empty }) => ({ key, label, onRemove: () => setFilters({ ...filters, ...empty }) }));
  const n = found ?? count;

  const field = (d: FilterDef<F>) => {
    if (d.type === "own") {
      return d.render?.(draft, change);
    }
    if (d.type === "sizes") {
      const on = valuesOf(draft[d.key]);
      return (
        <FilterField label={d.label}>
          {() => (
            <div className="uk-prod-size-pick" role="group" aria-label={tr("common.sizes")}>
              <Pill selected={on.length === 0} onClick={() => set(d.key, "")}>
                {tr("kit.all")}
              </Pill>
              {d.options.map(([v, t]) => (
                <Pill key={v} selected={on.includes(v)} onClick={() => set(d.key, (on.includes(v) ? on.filter((x) => x !== v) : [...on, v]).join(";"))}>
                  {t}
                </Pill>
              ))}
            </div>
          )}
        </FilterField>
      );
    }
    if (d.type === "groups")
      return phone ? (
        <phone.Groups label={d.label} groups={d.groups} value={draft[d.key]} onChange={(v) => set(d.key, v)} />
      ) : (
        <FilterField label={d.label}>{(id) => <GroupPick id={id} label={d.label} groups={d.groups} value={draft[d.key]} onChange={(v) => set(d.key, v)} />}</FilterField>
      );
    if (phone)
      return d.type === "period" ? (
        <phone.Period label={d.label} value={draft[d.key]} today={todayIso()} future={d.future} onChange={(v) => set(d.key, v)} />
      ) : (
        <phone.Choice label={d.label} many={d.type === "many"} value={draft[d.key]} options={d.options} empty={d.empty} onChange={(v) => set(d.key, v)} />
      );
    return (
      <FilterField label={d.label}>
        {(id) =>
          d.type === "period" ? (
            <PeriodPick id={id} label={d.label} value={draft[d.key]} today={todayIso()} future={d.future} onChange={(v) => set(d.key, v)} />
          ) : (
            <PickList id={id} label={d.label} many={d.type === "many"} value={draft[d.key]} options={[["", d.empty ?? tr("kit.all"), ""], ...d.options]} onChange={(v) => set(d.key, v)} />
          )
        }
      </FilterField>
    );
  };

  // Поле, в котором выбирать не из чего, не показывается: мест нет — нет и «Зоны».
  const shown = inOrder(defs).filter((d) => !("options" in d) || d.options.length > 0 || draft[d.key] !== "");
  const panel = open && (
    <FilterPanel
      columns={columns}
      onClose={toggle}
      onReset={() => setDraft(none)}
      // «Сбросить» — только когда есть что сбрасывать (замечание 209).
      canReset={filtersDiffer(draft, none)}
      onShow={() => {
        if (!valid(draft)) return;
        if (filtersDiffer(draft, none)) setFilters(draft);
        else clear();
        setOpen(false);
      }}
      found={n === null ? null : `${n} ${plural(n, forms)}`}
      showLabel={tr("common.show_count", { count: n ?? 0, count2: plural(n ?? 0, showForms) })}
    >
      {shown.map((d) => (
        <Fragment key={d.key}>{field(d)}</Fragment>
      ))}
    </FilterPanel>
  );
  return { chips, panel, on: chips.length > 0, toolbar: { filterCount: chips.length, filtersOpen: open, onToggleFilters: toggle } };
}

