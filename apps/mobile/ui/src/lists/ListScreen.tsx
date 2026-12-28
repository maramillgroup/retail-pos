import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon, PhoneContext, filtersDiffer, fold, otherLayout, type IconName } from "@retail/ui-kit";
import { CHANGED_EVENT } from "@desktop/api/client";
import { prefs } from "@desktop/app/prefs";
import { useFilters, type FilterDef } from "@desktop/app/filters";
import { useEnv, useLoad, type Env } from "../app/env";
import { phoneKit } from "../app/kit";
import { go } from "../app/nav";
import { PhotosShown, usePhotos, type PhotoList } from "../app/photos";
import { phonePrefs, shareText } from "../app/phone";
import { tr } from "../i18n";
import { ActionSheet, Btn, Empty, Failed, Header, IconBtn, Loading, PickSheet, type ActionItem } from "../ui/parts";
import { RowBody, Swipe, type RowView, type SwipeAction } from "../ui/Row";
import { PrintRows, type PrintJob } from "./PrintRows";

/** Значения фильтров; пусто — фильтра нет, несколько — через «;» (ADR-0102). */
export type Filters = Record<string, string>;

export interface SortDef<R> {
  key: string;
  label: string;
  by: (a: R, b: R) => number;
}

/** «Фильтры» списка — те же поля и правила, что на компьютере (ADR-0102). */
export interface ListFilter<D, F extends { [K in keyof F]: string }> {
  /** Без фильтров: так список открывается, пока сотрудник ничего не выбрал. */
  none: F;
  fields: (data: D | null, env: Env) => FilterDef<F>[];
  /** «товар / товара / товаров» — «Найдено: 24 товара». */
  forms: [string, string, string];
  /** Сколько найдётся; нет — считаются загруженные строки. */
  count?: (env: Env, f: F, q: string) => Promise<number>;
  /** Поля заполнены без ошибок: цена «от» не больше «до». */
  valid?: (f: F) => boolean;
}

/**
 * Список: что загрузить, как показать строку, какие есть фильтры и действия. Вид, сдвиг строк, выделение, поиск,
 * фильтры и порядок у всех списков одни (решение владельца 26.12.2026).
 */
export interface ListDef<D, R, F extends { [K in keyof F]: string } = Filters> {
  key: string;
  load: (env: Env, f: F, q: string) => Promise<D>;
  rows: (data: D) => R[];
  id: (r: R) => string;
  view: (r: R, env: Env) => RowView;
  /** Раздел внутри списка: «Сегодня», зона склада. */
  group?: (r: R) => string;
  href?: (r: R) => string | null;
  /** Своё нажатие на строку; `true` — обработано. */
  onTap?: (r: R, env: Env, reload: () => void) => boolean;
  filter?: ListFilter<D, F>;
  sorts?: SortDef<R>[];
  /** Поиск на телефоне по загруженным строкам: у этого списка на сервере поиска нет. */
  match?: (r: R, q: string) => boolean;
  /** Фильтры на телефоне: сервер отдаёт этот список целиком. */
  keep?: (r: R, f: F) => boolean;
  /** Строку можно печатать: у черновика печатать нечего. */
  printable?: (r: R) => boolean;
  left?: (r: R, env: Env, reload: () => void) => SwipeAction[];
  actions?: (r: R, env: Env, reload: () => void) => ActionItem[];
  /** Печать строк: этикетки или таблица списка. */
  print?: (rows: R[], env: Env) => PrintJob | null;
  plus?: (env: Env) => ActionItem[];
  menu?: (env: Env, reload: () => void, data: D | null) => ActionItem[];
  /** Событие окна, по которому список загружается заново сразу. */
  reloadOn?: string;
  /** Над строками: сообщение с действием («Ноябрь закончился»). */
  top?: (data: D, env: Env, reload: () => void) => ReactNode;
  empty?: string;
  icon?: IconName;
  /** В строках есть фото товара — его можно убрать в «⋯». */
  photos?: PhotoList;
}

interface Saved {
  /** Фильтры прежнего вида (без `v`) не читаются. */
  v: 2;
  f: Filters;
  sort: string;
}

const NONE: Filters = {};
const KIT = phoneKit(null);

/** Строк за раз; следующие — когда до конца остаётся полтора экрана. */
const PORTION = 60;

/** Где остановились в списке, открыв карточку: «Назад» возвращает к той же строке и тому же поиску. */
const LEFT = new Map<string, { top: number; shown: number; q: string }>();

interface ScreenProps<D, R> {
  // Свои фильтры у каждого списка: экран работает с ними как со строками.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  def: ListDef<D, R, any>;
  title: string;
  chips?: ReactNode;
  onMenu?: () => void;
  onBack?: () => void;
  q0?: string;
  /** Отбор по ссылке — временный: сохранённые фильтры списка он не меняет. */
  preset?: Filters;
}

export const ListScreen = <D, R>(p: ScreenProps<D, R>) => (
  <PhoneContext.Provider value={KIT}>
    <Rows {...p} />
  </PhoneContext.Provider>
);

function Rows<D, R>({ def, title, chips, onMenu, onBack, q0 = "", preset }: ScreenProps<D, R>) {
  const env = useEnv();
  const none: Filters = def.filter?.none ?? NONE;
  const start = useMemo<Saved>(() => {
    const saved = prefs.listState<Saved>(`m.${def.key}`);
    const f = saved?.v === 2 ? saved.f : {};
    // Переход из общего поиска — без фильтров: найденное не прячется за запомненным отбором.
    return { v: 2, f: { ...none, ...(preset ?? (q0 ? {} : f)) }, sort: saved?.sort ?? def.sorts?.[0]?.key ?? "" };
  }, [def, preset, q0, none]);
  const [state, setState] = useState(start);
  const [back] = useState(() => (preset || q0 ? undefined : LEFT.get(def.key)));
  const [q, setQ] = useState(back?.q ?? q0);
  const [asked, setAsked] = useState(q.trim());
  const [search, setSearch] = useState(q !== "");
  const [panel, setPanel] = useState<"sort" | "menu" | "plus" | "picked" | null>(null);
  const [row, setRow] = useState<R | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const [job, setJob] = useState<PrintJob | null>(null);
  const look = phonePrefs().look;
  const [photos, photoItem] = usePhotos(def.photos);

  useEffect(() => {
    const t = window.setTimeout(() => setAsked(q.trim()), 250);
    return () => window.clearTimeout(t);
  }, [q]);
  const keep = (s: Saved) => prefs.saveListState(`m.${def.key}`, s);
  const saved = (): Filters => {
    const kept = prefs.listState<Saved>(`m.${def.key}`);
    return { ...none, ...(kept?.v === 2 ? kept.f : {}) };
  };
  // Отбор ссылки ещё стоит — вид временный, не сохраняется; сняли его и ничего не выбрали — снова сохранённые фильтры (замечание 8 к b1.5).
  const link = useRef(preset ?? null);
  const setFilters = (f: Filters) => {
    const of = link.current;
    if (of && Object.keys(of).every((k) => f[k] === of[k])) return setState({ ...state, f });
    link.current = null;
    const next = { ...state, f: of && f !== none && !filtersDiffer(f, none) ? saved() : f };
    setState(next);
    keep(next);
  };
  const setSort = (sort: string) => {
    setState({ ...state, sort });
    keep({ v: 2, f: saved(), sort });
  };
  const server = def.match ? "" : asked;
  const { data, error, reload, stale } = useLoad(`${def.key} ${def.keep ? "" : JSON.stringify(state.f)} ${server}`, () => def.load(env, state.f, server));
  useEffect(() => {
    let t: number | undefined;
    const on = () => {
      window.clearTimeout(t);
      t = window.setTimeout(reload, 400);
    };
    window.addEventListener(CHANGED_EVENT, on);
    const now = def.reloadOn;
    if (now) window.addEventListener(now, reload);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener(CHANGED_EVENT, on);
      if (now) window.removeEventListener(now, reload);
    };
  }, [reload, def.reloadOn]);

  const found = useCallback(
    (data: D, f: Filters) => {
      const words = def.match && asked ? fold(asked).split(/\s+/) : [];
      // Набрано в другой раскладке: «lfhmz» — «дарья».
      const keys = def.match && asked ? fold(otherLayout(asked)).split(/\s+/) : [];
      return def.rows(data).filter((r) => (!def.keep || def.keep(r, f)) && [words, keys].some((q) => q.every((w) => def.match?.(r, w))));
    },
    [def, asked],
  );
  const rows = useMemo(() => {
    if (!data) return [];
    const list = found(data, state.f);
    const by = def.sorts?.find((s) => s.key === state.sort)?.by;
    return by ? [...list].sort(by) : list;
  }, [data, def, found, state]);

  // Строки — порциями: у магазина их тысячи, а слабый телефон рисует все сразу больше десяти секунд.
  const [shown, setShown] = useState(back?.shown ?? PORTION);
  const box = useRef<HTMLDivElement>(null);
  const tail = useRef<HTMLDivElement>(null);
  const of = useRef([asked, state]);
  useEffect(() => {
    if (of.current[0] === asked && of.current[1] === state) return;
    of.current = [asked, state];
    setShown(PORTION);
  }, [asked, state]);
  const ready = data !== null;
  useLayoutEffect(() => {
    if (!ready) return;
    LEFT.delete(def.key);
    if (back && box.current) box.current.scrollTop = back.top;
  }, [ready, back, def]);
  const rest = rows.length > shown;
  useEffect(() => {
    if (!rest || !tail.current) return;
    const seen = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setShown((n) => n + PORTION), { root: box.current, rootMargin: "1500px 0px" });
    seen.observe(tail.current);
    return () => seen.disconnect();
  }, [rest, shown]);

  const bar = useFilters<Filters>({
    filters: state.f,
    setFilters,
    clear: () => setFilters(none),
    none,
    forms: def.filter?.forms ?? ["", "", ""],
    count: data && rows.length,
    countOf: async (f) => {
      if (def.keep && data) return found(data, f).length;
      return def.filter?.count ? def.filter.count(env, f, server) : found(await def.load(env, f, server), f).length;
    },
    valid: def.filter?.valid,
    defs: def.filter?.fields(data, env) ?? [],
  });

  const chosen = picked ? rows.filter((r) => picked.has(def.id(r))) : [];
  const share = (list: R[]) =>
    void shareText([title, ...list.map((r) => rowText(def.view(r, env)))].join("\n")).then(
      (how) => how === "copied" && env.toast(tr("m.copied")),
      () => env.toast(tr("kit.share_failed")),
    );
  const print = (list: R[]) => setJob(def.print?.(list, env) ?? { title, rows: list.map((r) => def.view(r, env)) });
  const open = (r: R) => {
    if (def.onTap?.(r, env, reload)) return;
    const href = def.href?.(r);
    if (!href) return setRow(r);
    LEFT.set(def.key, { top: box.current?.scrollTop ?? 0, shown, q });
    go(href);
  };
  const plus = def.plus?.(env) ?? [];
  const menu: ActionItem[] = [
    ...(def.sorts && def.sorts.length > 1 ? [{ key: "sort", label: tr("m.sort"), icon: "readAll" as const, run: () => setPanel("sort") }] : []),
    ...(rows.length ? [{ key: "select", label: tr("m.select"), icon: "checkCircle" as const, run: () => setPicked(new Set()) }] : []),
    ...(rows.length ? [{ key: "print", label: tr("kit.print"), icon: "print" as const, run: () => print(rows) }] : []),
    ...(rows.length ? [{ key: "share", label: tr("kit.share"), icon: "share" as const, run: () => share(rows) }] : []),
    ...(look === "rows" ? photoItem : []),
    ...(def.menu?.(env, reload, data) ?? []),
  ];
  const rowActions = (r: R): ActionItem[] => {
    const href = def.href?.(r);
    return [...(href ? [{ key: "open", label: tr("kit.open"), icon: "forward" as const, run: () => go(href) }] : []), ...(def.actions?.(r, env, reload) ?? []), { key: "select", label: tr("m.select"), icon: "checkCircle", run: () => setPicked(new Set([def.id(r)])) }];
  };
  let group = "";

  return (
    <>
      {picked ? (
        <Header title={tr("m.selected", { n: chosen.length })} onBack={() => setPicked(null)}>
          <IconBtn icon="print" label={tr("kit.print")} disabled={!chosen.length} onClick={() => print(chosen)} />
          <IconBtn icon="share" label={tr("kit.share")} disabled={!chosen.length} onClick={() => share(chosen)} />
          <IconBtn icon="more" label={tr("m.actions")} onClick={() => setPanel("picked")} />
        </Header>
      ) : search ? (
        <header className="m-head">
          <label className="m-search">
            <Icon name="search" size={20} />
            <input type="search" autoFocus data-keyboard aria-label={tr("kit.search")} placeholder={tr("kit.search")} value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <IconBtn
            icon="close"
            label={tr("kit.clear_search")}
            onClick={() => {
              setQ("");
              setAsked("");
              setSearch(false);
            }}
          />
        </header>
      ) : (
        <Header title={title} onMenu={onMenu} onBack={onBack}>
          <IconBtn icon="search" label={tr("kit.search")} onClick={() => setSearch(true)} />
          <IconBtn icon="barcode" label={tr("m.scan")} onClick={() => go("#/scan")} />
          {def.filter && <IconBtn icon="filter" label={tr("kit.filters")} badge={bar.chips.length} onClick={bar.toolbar.onToggleFilters} />}
          <IconBtn icon="more" label={tr("kit.more_menu")} disabled={!menu.length} onClick={() => setPanel("menu")} />
          {plus.length > 0 && <IconBtn icon="plusBold" label={plus[0].label} accent onClick={() => (plus.length === 1 ? plus[0].run() : setPanel("plus"))} />}
        </Header>
      )}
      {!picked && chips}
      <div ref={box} className="m-scroll" data-look={look} data-stale={stale || undefined}>
        {bar.on && (
          <div className="m-active">
            {bar.chips.map((c) => (
              <button key={c.key} type="button" aria-label={tr("kit.remove_filter", { c: c.label })} onClick={c.onRemove}>
                {c.label}
                <Icon name="close" size={16} />
              </button>
            ))}
          </div>
        )}
        {error && <Failed text={error} onRetry={reload} />}
        {!data && !error && <Loading />}
        {data && rows.length === 0 && (
          <Empty icon={def.icon} title={bar.on || asked ? tr("kit.nothing_found") : (def.empty ?? tr("m.empty_list"))}>
            {(bar.on || asked) && (
              <Btn
                onClick={() => {
                  setQ("");
                  setAsked("");
                  setFilters(none);
                }}
              >
                {tr("kit.reset_filters")}
              </Btn>
            )}
          </Empty>
        )}
        {data && def.top?.(data, env, reload)}
        <PhotosShown.Provider value={photos}>
          <div className="m-rows">
            {rows.slice(0, shown).map((r) => {
              const id = def.id(r);
              const v = def.view(r, env);
              const g = def.group?.(r) ?? "";
              const head = g !== group ? g : "";
              group = g;
              const selected = picked?.has(id);
              const toggle = () =>
                setPicked((s) => {
                  const next = new Set(s);
                  if (!next.delete(id)) next.add(id);
                  return next;
                });
              return (
                <div key={id}>
                  {head && <h2 className="m-group">{head}</h2>}
                  <Swipe
                    label={rowText(v)}
                    selected={selected}
                    left={picked ? [] : (def.left?.(r, env, reload) ?? (def.printable?.(r) === false ? [] : [{ key: "print", label: tr("kit.print"), icon: "print", tone: "main", run: () => print([r]) }]))}
                    right={
                      picked
                        ? []
                        : [
                            { key: "share", label: tr("kit.share"), icon: "share", run: () => share([r]) },
                            { key: "more", label: tr("m.actions"), icon: "more", run: () => setRow(r) },
                          ]
                    }
                    onTap={() => (picked ? toggle() : open(r))}
                    onHold={picked ? undefined : () => setPicked(new Set([id]))}
                  >
                    <RowBody row={v} select={picked ? Boolean(selected) : undefined} compact={look === "compact"} />
                  </Swipe>
                </div>
              );
            })}
            {rest && <div ref={tail} />}
          </div>
        </PhotosShown.Provider>
      </div>

      {bar.panel}
      {panel === "sort" && (
        <PickSheet
          title={tr("m.sort")}
          options={(def.sorts ?? []).map((s) => ({ key: s.key, label: s.label }))}
          value={state.sort}
          onPick={(sort) => {
            setSort(sort);
            setPanel(null);
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === "menu" && <ActionSheet title={title} actions={menu} onClose={() => setPanel((p) => (p === "menu" ? null : p))} />}
      {panel === "plus" && <ActionSheet title={title} actions={plus} onClose={() => setPanel(null)} />}
      {panel === "picked" && (
        <ActionSheet
          title={tr("m.selected", { n: chosen.length })}
          actions={[
            { key: "all", label: tr("kit.select_page"), icon: "readAll", run: () => setPicked(new Set(rows.map(def.id))) },
            { key: "none", label: tr("common.clear_selection"), icon: "close", run: () => setPicked(null) },
          ]}
          onClose={() => setPanel(null)}
        />
      )}
      {row && <ActionSheet title={def.view(row, env).title} sub={def.view(row, env).sub} actions={rowActions(row)} onClose={() => setRow(null)} />}
      {job && <PrintRows job={job} onClose={() => setJob(null)} />}
    </>
  );
}

/** Строка словами: для «Поделиться» и для чтения с экрана. */
export const rowText = (v: RowView) => [v.title, v.sub, v.value, v.tag?.text].filter(Boolean).join(", ");
