import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ConfirmDialog, Icon, PhoneContext, PickAll, filtersDiffer, fold, otherLayout, plural, type IconName } from "@retail/ui-kit";
import { CHANGED_EVENT, RequestError } from "@desktop/api/client";
import { noBarcodeText } from "@desktop/app/scan";
import { prefs } from "@desktop/app/prefs";
import { useFilters, type FilterDef } from "@desktop/app/filters";
import { useServerTotals } from "@desktop/modules/stock/totals";
import { act, type ActScreen } from "../app/Act";
import { failText, useEnv, useLoad, type Env } from "../app/env";
import { phoneKit } from "../app/kit";
import { go } from "../app/nav";
import { PhotosShown, usePhotos, type PhotoList } from "../app/photos";
import { phonePrefs } from "../app/phone";
import { tr, trForms } from "../i18n";
import { CodeScanner } from "../scan/CodeScanner";
import { Bar } from "../ui/Bar";
import { FilterChoice } from "../ui/Filters";
import { ActionSheet, Btn, Empty, Failed, Header, IconBtn, Loading, type ActionItem } from "../ui/parts";
import { RowBody, Swipe, type RowView, type SwipeAction } from "../ui/Row";
import { fieldSort, rowOf, sortFields, sortKey, sorterOf, tableOf, type FieldDef, type Totals } from "./fields";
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
  /** Штрихкод в поле поиска: что искать по отсканированному коду; нет — кнопки штрихкода в поле нет (ADR-0149). */
  scan?: (code: string, env: Env) => string | Promise<string>;
  /** Поиск на телефоне по загруженным строкам: у этого списка на сервере поиска нет. */
  match?: (r: R, q: string) => boolean;
  /** Фильтры на телефоне: сервер отдаёт этот список целиком. */
  keep?: (r: R, f: F) => boolean;
  /** Подпись первого столбца в таблице для печати: «Товар», «№». */
  name?: string;
  /** Сведения в строке — столбцы компьютера; какие показывать, выбирают в «Виде списков». */
  fields?: FieldDef<R>[];
  /** Экран, чьё окно «Поделиться» открывается сдвигом вправо. */
  act?: (r: R) => ActScreen;
  /** «Поделиться» своим окном. */
  share?: (r: R, env: Env) => void;
  /** Человек: сдвиг вправо — «Позвонить», влево — WhatsApp. */
  person?: (r: R, env: Env) => { right: SwipeAction[]; left: SwipeAction[] };
  /** Сдвиг влево: отменить, вернуть, убрать. */
  left?: (r: R, env: Env, reload: () => void) => SwipeAction[];
  /** Черновик, который сотрудник может удалить: сдвигом или несколько сразу. */
  draft?: (r: R, env: Env) => boolean;
  drop?: (r: R, env: Env) => Promise<unknown>;
  /** Выбранные строки: количество и сумма рядом с «Выбрано» — те же, что на компьютере. */
  picked?: (rows: R[], env: Env, f: F, q: string) => string | Promise<string>;
  /** «Итого» под таблицей выбранных строк при печати. */
  sums?: (rows: R[], env: Env, f: F, q: string) => Totals | Promise<Totals>;
  /** Печать строк: этикетки или таблица списка. */
  print?: (rows: R[], env: Env) => PrintJob | null;
  plus?: (env: Env) => ActionItem[];
  /** Свои значки шапки: у уведомлений — «Прочитать все» и «Настройки». */
  tools?: (env: Env, reload: () => void) => ActionItem[];
  /** Сервер отдаёт список порциями: сколько всего строк и следующая порция — вместе с уже загруженными. */
  total?: (data: D) => number;
  more?: (env: Env, f: F, q: string, data: D) => Promise<D>;
  /** Событие окна, по которому список загружается заново сразу. */
  reloadOn?: string;
  /** Над строками: сообщение с действием («Ноябрь закончился»). */
  top?: (data: D, env: Env, reload: () => void, f: F) => ReactNode;
  empty?: string;
  icon?: IconName;
  /** В строках есть фото товара — его можно убрать в «Виде списков». */
  photos?: PhotoList;
}

interface Saved {
  /** Фильтры прежнего вида (без `v`) не читаются. */
  v: 2;
  f: Filters;
  sort: string;
}

const NONE: Filters = {};
/** Порядок строк — последним полем «Фильтров»: своей кнопки у него нет. */
const SORT = "~sort";
const DRAFTS = trForms("m.draft_forms");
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

function Rows<D, R>({ def, title, chips, onBack, q0 = "", preset }: ScreenProps<D, R>) {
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
  const [camera, setCamera] = useState(false);
  const [panel, setPanel] = useState<"plus" | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  /** Черновики, об удалении которых спрашивает окно. */
  const [dropping, setDropping] = useState<R[] | null>(null);
  const [job, setJob] = useState<PrintJob | null>(null);
  const look = phonePrefs().look;
  const photos = usePhotos(def.photos);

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
  const cleared = useRef(false);
  const setFilters = ({ [SORT]: sort = "", ...f }: Filters) => {
    const of = link.current;
    if (of && Object.keys(of).every((k) => f[k] === of[k])) {
      setState({ ...state, f, sort });
      if (sort !== state.sort) keep({ v: 2, f: saved(), sort });
      return;
    }
    link.current = null;
    const next: Saved = { v: 2, sort, f: of && !cleared.current && !filtersDiffer(f, none) ? saved() : f };
    cleared.current = false;
    setState(next);
    keep(next);
  };
  /** «Сбросить»: и запомненный отбор тоже. Порядок строк при сбросе — прежний, у снятия одной таблетки — тоже. */
  const clear = () => {
    cleared.current = true;
    setFilters({ ...none, [SORT]: state.sort });
  };
  const server = def.match ? "" : asked;
  const { data: first, error, reload, stale } = useLoad(`${def.key} ${def.keep ? "" : JSON.stringify(state.f)} ${server}`, () => def.load(env, state.f, server));
  const [added, setAdded] = useState<{ to: D; data: D } | null>(null);
  const data = added && added.to === first ? added.data : first;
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
  const ordered = useCallback(
    (list: R[]) => {
      const by = sorterOf(def, state.sort, env) ?? def.sorts?.find((s) => s.key === state.sort)?.by;
      return by ? [...list].sort(by) : list;
    },
    [def, state.sort, env],
  );
  const rows = useMemo(() => (data ? ordered(found(data, state.f)) : []), [data, found, ordered, state.f]);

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
  const total = data === null ? 0 : (def.total?.(data) ?? rows.length);
  const rest = rows.length > shown || (def.more !== undefined && total > rows.length);
  useEffect(() => {
    if (!rest || !tail.current) return;
    let live = true;
    const next = () => {
      if (rows.length > shown) return setShown((n) => n + PORTION);
      if (first === null || data === null) return;
      seen.disconnect();
      def.more?.(env, state.f, server, data).then(
        (d) => live && setAdded({ to: first, data: d }),
        (e: unknown) => {
          const text = live && failText(env, e, tr("m.load_failed"));
          if (text) env.toast(text);
        },
      );
    };
    const seen = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && next(), { root: box.current, rootMargin: "1500px 0px" });
    seen.observe(tail.current);
    return () => {
      live = false;
      seen.disconnect();
    };
    // Следующая порция — от показанных строк; остальное меняется вместе с ними.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rest, shown, data]);

  const sorts = def.sorts ?? [];
  const byField = sortFields(def, env);
  const usual = sorts[0]?.label ?? tr("m.sort_usual");
  const current = useMemo(() => ({ ...state.f, [SORT]: state.sort }), [state]);
  const bar = useFilters<Filters>({
    filters: current,
    setFilters,
    clear: () => {
      cleared.current = true;
      setFilters({ ...none, [SORT]: "" });
    },
    none: useMemo(() => ({ ...none, [SORT]: "" }), [none]),
    forms: def.filter?.forms ?? ["", "", ""],
    count: data && (def.total ? total : rows.length),
    countOf: async (draft) => {
      const f = Object.fromEntries(Object.entries(draft).filter(([k]) => k !== SORT));
      if (def.keep && data) return found(data, f).length;
      return def.filter?.count ? def.filter.count(env, f, server) : found(await def.load(env, f, server), f).length;
    },
    valid: def.filter?.valid,
    defs: [
      ...((def.filter?.fields(data, env) as FilterDef<Filters>[] | undefined) ?? []),
      ...(sorts.length > 1 || byField.length > 0
        ? [
            {
              key: SORT,
              label: tr("m.sort"),
              at: "money" as const,
              type: "own" as const,
              none: {},
              text: () => "",
              render: (f: Filters, change: (part: Filters) => void) => {
                const at = fieldSort(f[SORT] ?? "");
                return (
                  <>
                    <FilterChoice label={tr("m.sort")} value={at?.value ?? f[SORT] ?? ""} empty={usual} options={[...sorts.slice(1).map((s) => [s.key, s.label] as const), ...byField.map((x) => [sortKey(x.key), x.label, tr("m.sort_by_column")] as const)]} onChange={(v) => change({ [SORT]: v })} />
                    {at && <FilterChoice label={tr("m.sort_dir")} value={at.down ? "down" : ""} empty={tr("m.sort_up")} options={[["down", tr("m.sort_down")]]} onChange={(v) => change({ [SORT]: sortKey(at.value, v === "down") })} />}
                  </>
                );
              },
            },
          ]
        : []),
    ],
  });

  const chosen = picked ? rows.filter((r) => picked.has(def.id(r))) : [];
  const pickedSum = useServerTotals(chosen.map(def.id), async () => (await def.picked?.(chosen, env, state.f, server)) ?? "");
  /** Отмечено всё: «Поделиться» выводит список целиком, а не только загруженную часть. */
  const every = chosen.length > 0 && chosen.length === rows.length;
  const count = every && def.more && data ? Math.max(chosen.length, def.total?.(data) ?? 0) : chosen.length;
  const isDraft = (r: R) => def.draft?.(r, env) ?? false;
  /** Несколько строк — таблицей списка: столбцы те же, что в «Виде списков»; у товаров и мест — ещё этикетки. */
  const shareRows = async (list: R[], selected = true) => {
    const own = def.print?.(list, env);
    try {
      const sums = own?.forms ? undefined : await def.sums?.(list, env, state.f, server);
      setJob({ title, rows: [], table: own?.forms ? undefined : tableOf(def, list, env, def.name ?? tr("common.name"), sums), ...own, whole: !selected });
    } catch (e) {
      const text = failText(env, e, tr("m.load_failed"));
      if (text) env.toast(text);
    }
  };
  /** Список целиком, с текущим поиском и фильтрами: недостающие порции догружаются. */
  const shareAll = async () => {
    if (!data || !rows.length) return env.toast(tr("kit.nothing_found"));
    let all: NonNullable<D> = data;
    try {
      while (def.more && def.rows(all).length < (def.total?.(all) ?? 0)) {
        const next: D = await def.more(env, state.f, server, all);
        if (!next) break;
        if (def.rows(next).length === def.rows(all).length) break;
        all = next;
      }
    } catch (e) {
      const text = failText(env, e, tr("m.load_failed"));
      return text ? env.toast(text) : undefined;
    }
    await shareRows(all === data ? rows : ordered(found(all, state.f)), false);
  };
  const canShare = Boolean(def.fields ?? def.print);
  const right = (r: R): SwipeAction[] => {
    if (def.person) return def.person(r, env).right;
    if (!canShare) return [];
    const screen = def.act?.(r);
    return [{ key: "share", label: tr("kit.share"), icon: "share", tone: "main", run: () => (def.share ? def.share(r, env) : screen ? act(env, screen, def.id(r), "share") : void shareRows([r])) }];
  };
  const left = (r: R): SwipeAction[] => {
    if (def.person) return def.person(r, env).left;
    if (isDraft(r)) return [{ key: "drop", label: tr("common.delete"), icon: "trash", tone: "bad", run: () => setDropping([r]) }];
    return def.left?.(r, env, reload) ?? [];
  };
  const drop = async (list: R[]) => {
    try {
      for (const r of list) await def.drop?.(r, env);
      env.toast(tr("m.deleted"));
    } catch (e) {
      const text = failText(env, e, tr("m.delete_failed"));
      if (text) env.toast(text);
    }
    setDropping(null);
    setPicked(null);
    reload();
  };
  const open = (r: R) => {
    if (def.onTap?.(r, env, reload)) return;
    const href = def.href?.(r);
    if (!href) return;
    LEFT.set(def.key, { top: box.current?.scrollTop ?? 0, shown, q });
    go(href);
  };
  const scanned = async (code: string) => {
    setCamera(false);
    try {
      const text = (await def.scan?.(code, env)) ?? "";
      setQ(text);
      setAsked(text);
    } catch (e) {
      const text = e instanceof RequestError && e.status === 404 ? noBarcodeText(code, tr("app.barcode_not_found_check_label", { code })) : failText(env, e, tr("app.find_by_barcode_failed"));
      if (text) env.toast(text);
    }
  };
  const plus = def.plus?.(env) ?? [];
  let group = "";

  return (
    <>
      {picked ? (
        <header className="m-head">
          <IconBtn icon="close" label={tr("common.clear_selection")} onClick={() => setPicked(null)} />
          <h1>
            <span>{tr("m.selected", { n: count })}</span>
            {pickedSum && <small>{pickedSum}</small>}
          </h1>
        </header>
      ) : search ? (
        <header className="m-head">
          <label className="m-search">
            <Icon name="search" size={20} />
            <input type="search" autoFocus data-keyboard aria-label={tr("kit.search")} placeholder={tr("kit.search")} value={q} onChange={(e) => setQ(e.target.value)} />
            {def.scan && <IconBtn icon="barcode" label={tr("kit.scan_barcode")} onClick={() => setCamera(true)} />}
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
        <Header title={title} onBack={onBack}>
          <IconBtn icon="search" label={tr("kit.search")} onClick={() => setSearch(true)} />
          {def.filter && <IconBtn icon="filter" label={tr("kit.filters")} badge={bar.chips.length} onClick={bar.toolbar.onToggleFilters} />}
          {def.tools?.(env, reload).map((t) => <IconBtn key={t.key} icon={t.icon} label={t.label} onClick={t.run} />)}
          {plus.length > 0 && <IconBtn icon="plusBold" label={plus.length > 1 ? tr("m.add") : plus[0].label} accent onClick={() => (plus.length === 1 ? plus[0].run() : setPanel("plus"))} />}
        </Header>
      )}
      {!picked && chips}
      {picked && <PickAll on={every} label={tr(every ? "stock.pick_none" : "stock.pick_all")} count={String(Math.max(rows.length, every ? count : 0))} onClick={() => setPicked(new Set(every ? [] : rows.map(def.id)))} />}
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
        {data && def.top && <div className="m-top">{def.top(data, env, reload, state.f)}</div>}
        {data && rows.length === 0 && (
          <Empty icon={def.icon} title={bar.on || asked ? tr("kit.nothing_found") : (def.empty ?? tr("m.empty_list"))}>
            {(bar.on || asked) && (
              <Btn
                onClick={() => {
                  setQ("");
                  setAsked("");
                  clear();
                }}
              >
                {tr("kit.reset_filters")}
              </Btn>
            )}
          </Empty>
        )}
        <PhotosShown.Provider value={photos}>
          <div className="m-rows">
            {rows.slice(0, shown).map((r) => {
              const id = def.id(r);
              const v = rowOf(def, r, env);
              // Порядок по столбцу перемешивает разделы: заголовок над каждой строкой не нужен.
              const g = fieldSort(state.sort) ? "" : (def.group?.(r) ?? "");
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
                    left={picked ? [] : right(r)}
                    right={picked ? [] : left(r)}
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
      {camera && <CodeScanner title={title} onCode={scanned} onClose={() => setCamera(false)} />}
      {panel === "plus" && <ActionSheet title={tr("m.add")} actions={plus} onClose={() => setPanel((p) => (p === "plus" ? null : p))} />}
      {picked && (
        <Bar
          items={[
            ...(canShare ? [{ icon: "share" as const, label: tr("kit.share"), disabled: !chosen.length, title: tr("m.pick_rows"), onClick: () => void (every ? shareAll() : shareRows(chosen)) }] : []),
            ...(def.drop ? [{ icon: "trash" as const, label: tr("common.delete"), danger: true, disabled: !chosen.some(isDraft), title: tr(chosen.length ? "m.only_drafts" : "m.pick_rows"), onClick: () => setDropping(chosen.filter(isDraft)) }] : []),
          ]}
        />
      )}
      {dropping && (
        <ConfirmDialog
          title={dropping.length === 1 ? tr("m.delete_draft_q") : tr("m.delete_drafts_q", { n: `${dropping.length} ${plural(dropping.length, DRAFTS)}` })}
          text={chosen.length > dropping.length ? tr("m.posted_stay", { n: chosen.length - dropping.length }) : dropping.length === 1 && dropping[0] ? rowText(rowOf(def, dropping[0], env)) : undefined}
          okLabel={tr("common.delete")}
          pin={false}
          onConfirm={() => drop(dropping)}
          onClose={() => setDropping(null)}
        />
      )}
      {job && <PrintRows job={job} onClose={() => setJob(null)} />}
    </>
  );
}

/** Строка словами: для «Поделиться» и для чтения с экрана. */
export const rowText = (v: RowView) => [v.title, v.sub, v.value, v.tag?.text].filter(Boolean).join(", ");
