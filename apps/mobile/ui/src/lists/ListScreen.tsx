import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon, PeriodField, dmy, fold, otherLayout, parseDmy, periodError, todayIso, type IconName } from "@retail/ui-kit";
import { CHANGED_EVENT } from "@desktop/api/client";
import { prefs } from "@desktop/app/prefs";
import { periodLabel } from "@desktop/modules/stock/pages/ReceiptList";
import { useEnv, useLoad, type Env } from "../app/env";
import { go } from "../app/nav";
import { PhotosShown, usePhotos, type PhotoList } from "../app/photos";
import { phonePrefs, shareText } from "../app/phone";
import { tr } from "../i18n";
import { ActionSheet, Btn, Empty, Failed, Field, Header, IconBtn, Loading, PickSheet, Seg, Sheet, type ActionItem } from "../ui/parts";
import { RowBody, Swipe, type RowView, type SwipeAction } from "../ui/Row";
import { PrintRows, type PrintJob } from "./PrintRows";

const without = (f: Record<string, string>, keys: string[]) => Object.fromEntries(Object.entries(f).filter(([k]) => !keys.includes(k)));

/** Значения фильтров строками; период — ключи `from` и `to`. */
export type Filters = Record<string, string>;

export interface FilterDef<D> {
  key: string;
  label: string;
  /** `period` — даты `from` и `to`; остальные — выбор одного значения. */
  period?: boolean;
  /** Сумма, вводится в поле. */
  money?: boolean;
  options?: (data: D | null) => [string, string][];
}

export interface SortDef<R> {
  key: string;
  label: string;
  by: (a: R, b: R) => number;
}

/**
 * Список: что загрузить, как показать строку, какие есть фильтры и действия. Вид, сдвиг строк, выделение, поиск,
 * фильтры и порядок у всех списков одни (решение владельца 26.12.2026).
 */
export interface ListDef<D, R> {
  key: string;
  load: (env: Env, f: Filters, q: string) => Promise<D>;
  rows: (data: D) => R[];
  id: (r: R) => string;
  view: (r: R, env: Env) => RowView;
  /** Раздел внутри списка: «Сегодня», зона склада. */
  group?: (r: R) => string;
  href?: (r: R) => string | null;
  /** Своё нажатие на строку; `true` — обработано. */
  onTap?: (r: R, env: Env, reload: () => void) => boolean;
  filters?: FilterDef<D>[];
  initial?: () => Filters;
  sorts?: SortDef<R>[];
  /** Поиск на телефоне по загруженным строкам: у этого списка на сервере поиска нет. */
  match?: (r: R, q: string) => boolean;
  /** Фильтры на телефоне: сервер отдаёт этот список целиком. */
  keep?: (r: R, f: Filters) => boolean;
  /** Строку можно печатать: у черновика печатать нечего. */
  printable?: (r: R) => boolean;
  left?: (r: R, env: Env, reload: () => void) => SwipeAction[];
  actions?: (r: R, env: Env, reload: () => void) => ActionItem[];
  /** Печать строк: этикетки или таблица списка. */
  print?: (rows: R[], env: Env) => PrintJob | null;
  plus?: (env: Env) => ActionItem[];
  menu?: (env: Env, reload: () => void, data: D | null) => ActionItem[];
  /** Над строками: сообщение с действием («Ноябрь закончился»). */
  top?: (data: D, env: Env, reload: () => void) => ReactNode;
  empty?: string;
  icon?: IconName;
  /** В строках есть фото товара — его можно убрать в «⋯». */
  photos?: PhotoList;
}

interface Saved {
  f: Filters;
  sort: string;
}

/** Строк за раз; следующие — когда до конца остаётся полтора экрана. */
const PORTION = 60;

/** Где остановились в списке, открыв карточку: «Назад» возвращает к той же строке и тому же поиску. */
const LEFT = new Map<string, { top: number; shown: number; q: string }>();

export function ListScreen<D, R>({ def, title, chips, onMenu, onBack, q0 = "", preset }: { def: ListDef<D, R>; title: string; chips?: ReactNode; onMenu?: () => void; onBack?: () => void; q0?: string; preset?: Filters }) {
  const env = useEnv();
  const start = useMemo<Saved>(() => {
    const saved = prefs.listState<Saved>(`m.${def.key}`);
    return { f: preset ?? saved?.f ?? def.initial?.() ?? {}, sort: saved?.sort ?? def.sorts?.[0]?.key ?? "" };
  }, [def, preset]);
  const [state, setState] = useState(start);
  const [back] = useState(() => (preset || q0 ? undefined : LEFT.get(def.key)));
  const [q, setQ] = useState(back?.q ?? q0);
  const [asked, setAsked] = useState(q.trim());
  const [search, setSearch] = useState(q !== "");
  const [panel, setPanel] = useState<"filter" | "sort" | "menu" | "plus" | "picked" | null>(null);
  const [row, setRow] = useState<R | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const [job, setJob] = useState<PrintJob | null>(null);
  const look = phonePrefs().look;
  const [photos, photoItem] = usePhotos(def.photos);

  useEffect(() => {
    const t = window.setTimeout(() => setAsked(q.trim()), 250);
    return () => window.clearTimeout(t);
  }, [q]);
  const save = (s: Saved) => {
    setState(s);
    prefs.saveListState(`m.${def.key}`, s);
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
    return () => {
      window.clearTimeout(t);
      window.removeEventListener(CHANGED_EVENT, on);
    };
  }, [reload]);

  const rows = useMemo(() => {
    if (!data) return [];
    const words = def.match && asked ? fold(asked).split(/\s+/) : [];
    // Набрано в другой раскладке: «lfhmz» — «дарья».
    const keys = def.match && asked ? fold(otherLayout(asked)).split(/\s+/) : [];
    const list = def.rows(data).filter((r) => (!def.keep || def.keep(r, state.f)) && [words, keys].some((q) => q.every((w) => def.match?.(r, w))));
    const by = def.sorts?.find((s) => s.key === state.sort)?.by;
    return by ? [...list].sort(by) : list;
  }, [data, def, asked, state]);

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

  const filters = def.filters ?? [];
  const today = todayIso();
  const on = filters.flatMap((d) => {
    if (d.money) return state.f[d.key] ? [{ key: d.key, text: `${d.label} ${state.f[d.key]}` }] : [];
    if (d.period) return state.f.from || state.f.to ? [{ key: d.key, text: periodLabel(state.f.from ?? "", state.f.to ?? "", today) }] : [];
    const v = state.f[d.key];
    return v ? [{ key: d.key, text: d.options?.(data).find(([k]) => k === v)?.[1] ?? d.label }] : [];
  });
  const drop = (d: string) => {
    const off = filters.find((x) => x.key === d)?.period ? ["from", "to"] : [d];
    save({ ...state, f: without(state.f, off) });
  };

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
          {filters.length > 0 && <IconBtn icon="filter" label={tr("kit.filters")} badge={on.length} onClick={() => setPanel("filter")} />}
          <IconBtn icon="more" label={tr("kit.more_menu")} disabled={!menu.length} onClick={() => setPanel("menu")} />
          {plus.length > 0 && <IconBtn icon="plusBold" label={plus[0].label} accent onClick={() => (plus.length === 1 ? plus[0].run() : setPanel("plus"))} />}
        </Header>
      )}
      {!picked && chips}
      <div ref={box} className="m-scroll" data-look={look} data-stale={stale || undefined}>
        {on.length > 0 && (
          <div className="m-active">
            {on.map((c) => (
              <button key={c.key} type="button" aria-label={tr("kit.remove_filter", { c: c.text })} onClick={() => drop(c.key)}>
                {c.text}
                <Icon name="close" size={16} />
              </button>
            ))}
          </div>
        )}
        {error && <Failed text={error} onRetry={reload} />}
        {!data && !error && <Loading />}
        {data && rows.length === 0 && (
          <Empty icon={def.icon} title={on.length || asked ? tr("kit.nothing_found") : (def.empty ?? tr("m.empty_list"))}>
            {(on.length > 0 || asked) && (
              <Btn
                onClick={() => {
                  setQ("");
                  setAsked("");
                  save({ ...state, f: {} });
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

      {panel === "filter" && (
        <FilterSheet
          filters={filters}
          data={data}
          value={state.f}
          onShow={(f) => {
            save({ ...state, f });
            setPanel(null);
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === "sort" && (
        <PickSheet
          title={tr("m.sort")}
          options={(def.sorts ?? []).map((s) => ({ key: s.key, label: s.label }))}
          value={state.sort}
          onPick={(sort) => {
            save({ ...state, sort });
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

function FilterSheet<D>({ filters, data, value, onShow, onClose }: { filters: FilterDef<D>[]; data: D | null; value: Filters; onShow: (f: Filters) => void; onClose: () => void }) {
  // Поля периода — «дд.мм.гггг», как их набирают; сервер ждёт «гггг-мм-дд».
  const [f, setF] = useState<Filters>(() => ({ ...value, ...(value.from && { from: dmy(value.from) }), ...(value.to && { to: dmy(value.to) }) }));
  const bad = filters.some((d) => d.period) && periodError(f.from ?? "", f.to ?? "", todayIso()) !== null;
  const show = () => {
    const from = parseDmy(f.from ?? "");
    const to = parseDmy(f.to ?? "");
    onShow({ ...without(f, ["from", "to"]), ...(from && { from }), ...(to && { to }) });
  };
  const [open, setOpen] = useState<FilterDef<D> | null>(null);
  // Варианты берутся из ответа сервера и не пропадают, пока список перезагружается.
  const known = useRef(new Map<string, [string, string][]>());
  const options = (d: FilterDef<D>) => {
    const list = d.options?.(data) ?? [];
    if (list.length) known.current.set(d.key, list);
    return known.current.get(d.key) ?? [];
  };
  const set = (key: string, v: string) =>
    setF((x) => (v ? { ...x, [key]: v } : without(x, [key])));
  return (
    <Sheet title={tr("kit.filters")} hold onClose={onClose}>
      {filters.map((d) => {
        if (d.period)
          return (
            <div key={d.key} className="m-period">
              <span className="m-label">{d.label}</span>
              <PeriodField
                from={f.from ?? ""}
                to={f.to ?? ""}
                today={todayIso()}
                onChange={(p) =>
                  setF((x) => {
                    const next: Filters = { ...x, from: p.from, to: p.to };
                    if (!p.from) delete next.from;
                    if (!p.to) delete next.to;
                    return next;
                  })
                }
              />
            </div>
          );
        if (d.money) return <Field key={d.key} label={d.label} inputMode="numeric" value={f[d.key] ?? ""} onChange={(e) => set(d.key, e.target.value.replace(/[^\d]/g, ""))} />;
        const list = options(d);
        if (list.length > 0 && list.length <= 3)
          return (
            <div key={d.key}>
              <span className="m-label">{d.label}</span>
              <Seg label={d.label} value={f[d.key] ?? ""} options={[["", tr("kit.all")], ...list] as [string, string][]} onChange={(v) => set(d.key, v)} />
            </div>
          );
        return (
          <button key={d.key} type="button" className="m-select" onClick={() => setOpen(d)}>
            <small>{d.label}</small>
            <b>{list.find(([k]) => k === f[d.key])?.[1] ?? tr("kit.all")}</b>
            <Icon name="chevronDown" size={20} />
          </button>
        );
      })}
      <div className="m-two">
        <Btn disabled={!Object.keys(f).length} onClick={() => setF({})}>
          {tr("kit.reset")}
        </Btn>
        <Btn kind="main" disabled={bad} onClick={show}>
          {tr("m.show_list")}
        </Btn>
      </div>
      {open && (
        <PickSheet
          title={open.label}
          options={[{ key: "", label: tr("kit.all") }, ...options(open).map(([key, label]) => ({ key, label }))]}
          value={f[open.key] ?? ""}
          onPick={(v) => {
            set(open.key, v);
            setOpen(null);
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </Sheet>
  );
}
