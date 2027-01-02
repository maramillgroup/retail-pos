import { Button } from "./components";
import { rememberShareAnchor } from "./native";
import { useBackdropClose } from "./backdrop";
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./icons";
import { usePhone } from "./phone";
import { formatDateTime } from "./format";
import { alignOfTitle } from "./table";
import { cellText, columnLetters, isNumberCell, type XlsxSheet } from "./xlsx";
import { tr } from "./i18n";
import { NOWRAP_TITLE } from "./i18n/data";

/** Сегодня «дд.мм.гггг»: лист печатается сегодня — к дате добавляется время. */
function dmyNow(): string {
  const d = new Date();
  const p = (x: number) => String(x).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
}

export type ShareOutput = "print" | "save" | "share";
export type ShareFile = "pdf" | "xlsx";

/** Вид листа A4: поля, шапка и подписи — из «Настройки › Печать», ориентация — по числу столбцов (ADR-0049). */
export interface SheetSettings {
  orientation: "portrait" | "landscape";
  margins: "normal" | "narrow" | "binding";
  logo: boolean;
  signatures: boolean;
}

/** Больше 7 столбцов — альбомный лист (ТЗ, решение 21.12.2026). */
export const LANDSCAPE_FROM = 8;
export function sheetOrientation(columns: number): SheetSettings["orientation"] {
  return columns >= LANDSCAPE_FROM ? "landscape" : "portrait";
}

/** Печатная форма: лист A4, лента чекового принтера или этикетки. Файл Excel бывает только у листа. */
export interface PrintFormOption {
  key: string;
  title: string;
  desc?: string;
  kind: "sheet" | "tape" | "labels";
  /** Форма недоступна: почему — в подсказке. */
  disabled?: string;
  /** Только на принтер: бейджи сотрудников — код нельзя сохранить файлом. */
  printOnly?: boolean;
}

/** «Добавить» у документа или «Части» у карточки. */
export interface PrintPartOption {
  key: string;
  label: string;
  desc?: string;
  on?: boolean;
  /** Всегда в составе, флажок серый: «Карточка — основные данные». */
  locked?: boolean;
}

export interface PrintChoice {
  output: ShareOutput;
  file: ShareFile;
  form: string;
  /** Отмеченные «Добавить» / «Части». */
  parts: string[];
}

/** Поля листа, мм: сверху, справа, снизу, слева. */
const MARGIN_MM: Record<SheetSettings["margins"], [number, number, number, number]> = {
  normal: [20, 20, 20, 20],
  narrow: [10, 10, 10, 10],
  binding: [20, 10, 20, 30],
};

const OUTPUTS: { value: ShareOutput; label: string }[] = [
  { value: "print", label: tr("kit.print") },
  { value: "save", label: tr("kit.save") },
  { value: "share", label: tr("kit.share") },
];

/**
 * Окно «Печать и экспорт» — одно для списков, документов и карточек (макет «Печать и экспорт», ADR-0049): слева
 * «Вывод», «Печатная форма», «Добавить» или «Части», «Формат»; справа предпросмотр и одна главная кнопка, которая
 * называется как выбранный вывод. Крестика нет: закрывают «Отмена», Esc и нажатие мимо окна.
 * На телефоне «Вывода» нет: здесь задают только вид, а печать, сохранение и отправка — в меню самого телефона (ADR-0127).
 */
export function PrintExportDialog({
  title,
  subtitle,
  forms,
  parts,
  partsLabel,
  initialForm,
  options,
  hint,
  warning,
  disabled,
  preview,
  onDone,
  onClose,
}: {
  title: string;
  subtitle: string;
  forms: PrintFormOption[];
  parts?: PrintPartOption[];
  partsLabel?: string;
  /** Форма при открытии («Печать этикеток» в баннере документа — сразу этикетки); иначе первая. */
  initialForm?: string;
  /** Настройки формы вместо «Формата»: «Вид этикетки», «Количество этикеток». */
  options?: (c: PrintChoice) => ReactNode;
  /** Строка-пояснение: ориентация, лента, лист Excel. */
  hint?: (c: PrintChoice) => ReactNode;
  /** Предупреждение над пояснением. */
  warning?: (c: PrintChoice) => ReactNode;
  /** Выводить нечего или данные ещё загружаются. */
  disabled?: (c: PrintChoice) => boolean;
  preview: (c: PrintChoice) => ReactNode;
  onDone: (c: PrintChoice) => void;
  onClose: () => void;
}) {
  const id = useId();
  const usable = forms.filter((f) => !f.disabled);
  const [c, setC] = useState<PrintChoice>(() => ({
    output: "print",
    file: "pdf",
    // Пусто — форму ещё не выбирали: действует форма по умолчанию, она может прийти с настройками позже окна.
    form: "",
    parts: (parts ?? []).filter((p) => p.on || p.locked).map((p) => p.key),
  }));
  const set = (p: Partial<PrintChoice>) => setC((x) => ({ ...x, ...p }));
  const form = forms.find((f) => f.key === c.form) ?? usable.find((f) => f.key === initialForm) ?? usable[0] ?? forms[0];
  const sheet = form?.kind === "sheet";
  // Печать — всегда лист; Excel — только файлом и только у таблиц.
  const phone = usePhone() !== null;
  const output = form?.printOnly || (phone && !sheet) ? "print" : phone ? "share" : c.output;
  const choice: PrintChoice = { ...c, output, form: form?.key ?? "", file: sheet && output !== "print" ? c.file : "pdf" };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('[role="radio"]')?.focus();
  }, []);
  // Предпросмотр на узком окне: лист уменьшается под ширину области, а не обрезается (замечание 122 к b1.6).
  const prevRef = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState(0);
  const [prevZoom, setPrevZoom] = useState(1);
  const fitRef = useRef<() => void>(() => undefined);
  useLayoutEffect(() => {
    const area = prevRef.current?.parentElement;
    if (!area || typeof ResizeObserver === "undefined") return;
    fitRef.current = () => {
      // Лист A4 — постоянной ширины (560 px, альбомный — 680 px) плюс поля области; Excel прокручивается.
      const page = prevRef.current?.querySelector<HTMLElement>(".uk-a4");
      const need = page ? (page.classList.contains("uk-a4--land") ? 680 : 560) + 36 : 0;
      // В узком окне половин нет (`display: contents`): ширина — всего окна (замечание 958).
      const width = area.clientWidth || (box.current?.clientWidth ?? 0);
      setPrevZoom((z) => {
        const next = need ? Math.min(1, width / need) : 1;
        return Math.abs(next - z) > 0.01 ? next : z;
      });
    };
    const ro = new ResizeObserver(() => fitRef.current());
    ro.observe(area);
    if (box.current) ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => fitRef.current());
  const backdrop = useBackdropClose(onClose);
  const off = !form || Boolean(form.disabled) || disabled?.(choice) === true;
  const hintText = hint?.(choice);
  const warn = warning?.(choice);
  return (
    <div className="uk-sh-bg" {...backdrop}>
      <section className="uk-sh" role="dialog" aria-modal="true" aria-labelledby={id} ref={box}>
        <div className="uk-sh__side">
          <header className="uk-sh__head">
            {!phone && (
              <span className="uk-sh__doc" aria-hidden="true">
                <Icon name="doc" size={20} strokeWidth={2} />
              </span>
            )}
            {/* Телефон: лист снизу, как в макете (замечание 1407): что делаем — заголовком, документ — под ним. */}
            <span className="uk-sh__titles">
              <b id={id}>{phone ? tr("kit.share") : title}</b>
              <span title={subtitle}>{phone ? [title, subtitle].filter(Boolean).join(" · ") : subtitle}</span>
            </span>
            {phone && (
              <button type="button" className="uk-sp__close" aria-label={tr("kit.close")} onClick={onClose}>
                <Icon name="close" size={20} strokeWidth={2} />
              </button>
            )}
          </header>
          <div className="uk-sh__body">
            {!phone && <Seg label={tr("kit.output")} value={output} onChange={(v) => set({ output: v })} options={form?.printOnly ? OUTPUTS.slice(0, 1) : OUTPUTS} />}
            <div className="uk-sh__field" role="radiogroup" aria-label={tr("kit.print_form")}>
              <span className="uk-sh__lbl">{tr("kit.print_form")}</span>
              {forms.map((f) => (
                <label key={f.key} className="uk-sh__check uk-sh__check--two" title={f.disabled} data-off={f.disabled ? true : undefined}>
                  <input type="radio" name={`${id}-form`} aria-label={f.title} checked={form?.key === f.key} disabled={Boolean(f.disabled)} onChange={() => set({ form: f.key })} />
                  <span>
                    <b>{f.title}</b>
                    {(f.disabled ?? f.desc) && <small>{f.disabled ?? f.desc}</small>}
                  </span>
                </label>
              ))}
            </div>
            {sheet && parts && parts.length > 0 && (
              <div className="uk-sh__field" role="group" aria-label={partsLabel ?? tr("kit.add_parts")}>
                <span className="uk-sh__lbl">{partsLabel ?? tr("kit.add_parts")}</span>
                {parts.map((p) => (
                  <label key={p.key} className="uk-sh__check uk-sh__check--two">
                    <input
                      type="checkbox"
                      aria-label={p.label}
                      checked={c.parts.includes(p.key)}
                      disabled={p.locked}
                      onChange={(e) => set({ parts: e.target.checked ? [...c.parts, p.key] : c.parts.filter((k) => k !== p.key) })}
                    />
                    <span>
                      <b>{p.label}</b>
                      {p.desc && <small>{p.desc}</small>}
                    </span>
                  </label>
                ))}
              </div>
            )}
            {options?.(choice)}
            {sheet && output !== "print" && (
              <Seg
                label={tr("kit.format")}
                value={c.file}
                onChange={(v) => set({ file: v })}
                options={[
                  { value: "pdf" as const, label: "PDF" },
                  { value: "xlsx" as const, label: "Excel" },
                ]}
              />
            )}
            {warn && (
              <span className="uk-sh__warn" role="status">
                {warn}
              </span>
            )}
            {hintText && <span className="uk-sh__hint">{hintText}</span>}
          </div>
        </div>
        <div className="uk-sh__right">
          <span className="uk-sh__prev-title">{pages > 1 ? tr("kit.preview_pages", { pages }) : tr("kit.preview")}</span>
          {/* Лист вписывается в ширину окна целиком — уменьшается, а не обрезается (замечание 122 к b1.6). */}
          <div className="uk-sh__prev" role="group" aria-label={tr("kit.preview")} ref={prevRef} style={prevZoom < 1 ? ({ zoom: prevZoom } as CSSProperties) : undefined}>
            <PageCount.Provider value={setPages}>{preview(choice)}</PageCount.Provider>
          </div>
          <footer className="uk-sh__foot">
            {!phone && (
              <Button variant="secondary" size="lg" onClick={onClose}>
                {tr("kit.cancel")}
              </Button>
            )}
            <Button
              variant="primary"
              size="lg"
              disabled={off}
              onClick={(e) => {
                if (choice.output === "share") rememberShareAnchor(e.currentTarget);
                onDone(choice);
              }}
            >
              {phone ? tr(choice.output !== "print" && choice.file === "xlsx" ? "kit.send_file" : "kit.send_or_print") : OUTPUTS.find((o) => o.value === output)?.label}
            </Button>
          </footer>
        </div>
      </section>
    </div>
  );
}

/** Лист Excel в предпросмотре: буквы столбцов, номера строк, закреплённая шапка, вкладки листов. */
export function ExcelSheet({ sheets }: { sheets: XlsxSheet[] }) {
  const [tab, setTab] = useState(0);
  const sheet = sheets[Math.min(tab, sheets.length - 1)];
  if (!sheet) return null;
  const first = sheet.title ? 2 : 1;
  const width = Math.max(sheet.header.length, ...sheet.rows.map((r) => r.length));
  const columns = Array.from({ length: width }, (_, i) => i);
  return (
    <div className="uk-xl">
      <div className="uk-xl__grid">
        <table>
          <thead>
            <tr>
              <th />
              {columns.map((i) => (
                <th key={i}>{columnLetters(i)}</th>
              ))}
            </tr>
            {sheet.title && (
              <tr>
                <td className="uk-xl__n">1</td>
                <td colSpan={width}>
                  <b>{sheet.title}</b>
                </td>
              </tr>
            )}
            <tr>
              <td className="uk-xl__n">{first}</td>
              {columns.map((i) => (
                <td key={i}>
                  <b>{sheet.header[i] ?? ""}</b>
                </td>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheet.rows.map((r, i) => (
              <tr key={i}>
                <td className="uk-xl__n">{first + 1 + i}</td>
                {columns.map((j) => (
                  <td key={j} data-align={isNumberCell(r[j] ?? null) ? "right" : undefined}>
                    {sheet.images?.find((m) => m.row === i && j === 0) ? <img className="uk-xl__img" src={sheet.images.find((m) => m.row === i)?.src} alt="" /> : cellText(r[j] ?? null)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="uk-xl__tabs" role="tablist" aria-label={tr("kit.sheets")}>
        {sheets.map((s, i) => (
          <button key={s.name} type="button" role="tab" aria-selected={s === sheet} className="uk-xl__tab" onClick={() => setTab(i)}>
            {s.name}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Лист A4 из окна «Печать и экспорт»: шапка с логотипом и реквизитами, заголовок, таблица или фото, подписи. */
export interface SheetDoc {
  title: string;
  subtitle: string;
  head: string[];
  rows: string[][];
  /** Утверждённая форма: строка справа над заголовком — «Приложение к приказу … · Форма З-1». */
  official?: string;
  /** Страница «Фото товаров»: снимки с подписями вместо таблицы. */
  photos?: { src: string; caption: string }[];
  /** Части карточки после основной таблицы: «Размеры и остатки», «История товара». */
  extra?: { title: string; head: string[]; rows: string[][] }[];
  /** Строка «Итого» под таблицей (замечание 55 к b1.2). */
  total?: string[];
  /** Итоги строкой под таблицей: «В ценах продажи: … · Наценка: …» (замечание 59 к b1.6). */
  summary?: string;
  /** Отметка рядом с заголовком: «Черновик». */
  mark?: string;
  /** Акт комиссии: «Утверждаю» над заголовком, текст акта, вместо «Сдал / Принял» — подписи комиссии. */
  act?: string;
  /** Печать списка: «… · напечатано 18.12.2026, 13:12» под заголовком вместо даты внизу (замечание 120 к b1.6). */
  stamp?: boolean;
  /** Строки подписей. */
  signatures?: boolean;
}

/** Сколько страниц в просмотре — в заголовок «Предварительный просмотр»: видно, что листов много, ещё до прокрутки. */
const PageCount = createContext<(pages: number) => void>(() => undefined);

/** Кусок листа, который между страницами не режется. Таблица режется по строкам, фото — по рядам. */
type Piece = { node: ReactNode; glue?: boolean } | { table: string[][]; head: string[]; total?: string[]; plain?: boolean; glue?: boolean } | { photos: { src: string; caption: string }[] };

const PHOTOS_IN_ROW = 3;

function piecesOf(d: SheetDoc, s: SheetSettings, store: { name: string; logo?: string | null; line: string }, date: string): Piece[] {
  const out: Piece[] = [];
  if (s.logo) {
    out.push({
      node: (
        <div className="uk-a4__hd">
          {store.logo && <img className="uk-a4__logo" src={store.logo} alt="" />}
          <span>
            <b>{store.name}</b>
            <br />
            {store.line}
          </span>
        </div>
      ),
    });
  }
  if (d.official) out.push({ node: <div className="uk-a4__official">{d.official}</div>, glue: true });
  if (d.act) {
    out.push({
      node: (
        <div className="uk-a4__approve">
          <b>{tr("kit.approve")}</b>
          <span>{tr("kit.approve_sign")}</span>
          <span>{tr("kit.approve_date")}</span>
        </div>
      ),
      glue: true,
    });
  }
  out.push({
    node: (
      <h3>
        {d.title}
        {d.mark && <span className="uk-a4__mark">{d.mark}</span>}
      </h3>
    ),
    glue: true,
  });
  out.push({ node: <div className="uk-a4__sub">{d.stamp ? tr("kit.printed_at", { subtitle: d.subtitle, toISOString: formatDateTime(new Date().toISOString()) }) : d.subtitle}</div>, glue: true });
  if (d.act) out.push({ node: <p className="uk-a4__act">{d.act}</p>, glue: true });
  if (d.photos) {
    if (d.photos.length > 0) out.push({ photos: d.photos });
  } else if (d.rows.length > 0) {
    out.push({ table: d.rows, head: d.head, total: d.total, glue: true });
    if (d.summary) out.push({ node: <p className="uk-a4__summary">{d.summary}</p>, glue: true });
  } else out.push({ node: <p className="uk-a4__sub">{tr("kit.no_rows")}</p>, glue: true });
  for (const t of d.extra ?? []) {
    out.push({ node: <h4 className="uk-a4__h4">{t.title}</h4> });
    out.push({ table: t.rows, head: t.head, plain: true, glue: true });
  }
  if (d.signatures) {
    out.push({
      node: (
        <div className="uk-a4__sign">
          {(d.act ? (["kit.commission_head", "kit.commission_member", "kit.commission_member"] as const) : (["kit.handed_over", "kit.accepted"] as const)).map((k, i) => (
            <span key={i}>{tr(k)}</span>
          ))}
        </div>
      ),
      glue: true,
    });
  }
  // Дата и время печати — видно на бумаге (замечание 99 к b1.6).
  if (!d.stamp) {
    out.push({
      node: (
        <div className="uk-a4__date">
          {tr("kit.print_date")} {date === dmyNow() ? formatDateTime(new Date().toISOString()) : date}
        </div>
      ),
      glue: true,
    });
  }
  return out;
}

/** Какие куски на странице: целый кусок, строки таблицы `from`–`to` (шапка — на каждой странице) или фото. */
interface Span {
  piece: number;
  from: number;
  to: number;
}

/** Место куска в сплошном листе: строка таблицы, ряд фото или кусок целиком. */
export interface SheetUnit {
  piece: number;
  /** Строка таблицы или первое фото ряда; `next` — следующая. */
  at: number;
  next: number;
  top: number;
  bottom: number;
  /** Высота шапки таблицы: повторяется, если страница начинается с середины таблицы. */
  head: number;
  /** Не отрывается от предыдущего: «Итого», подписи, дата, первая строка после заголовка. */
  glue: boolean;
}

/**
 * Страницы листа: сколько помещается в `page` (px). Кусок выше страницы остаётся на своей странице один — её печать
 * системы продолжит на следующем листе.
 */
export function sheetPages(units: SheetUnit[], page: number): SheetUnit[][] {
  const out: SheetUnit[][] = [];
  for (let a = 0; a < units.length; ) {
    const top = units[a].top - (units[a].at > 0 ? units[a].head : 0);
    let b = a + 1;
    while (b < units.length && units[b].bottom - top <= page) b++;
    if (b < units.length) {
      let cut = b;
      while (cut > a && units[cut].glue) cut--;
      if (cut > a) b = cut;
    }
    out.push(units.slice(a, b));
    a = b;
  }
  return out;
}

const spansOf = (units: SheetUnit[]): Span[] => {
  const out: Span[] = [];
  for (const u of units) {
    const last = out[out.length - 1];
    if (last?.piece === u.piece) last.to = u.next;
    else out.push({ piece: u.piece, from: u.at, to: u.next });
  }
  return out;
};

const wholeOf = (p: Piece): number => ("table" in p ? p.table.length + (p.total ? 1 : 0) : "photos" in p ? p.photos.length : 1);

function PieceView({ piece, from, to, widths }: { piece: Piece; from: number; to: number; widths?: number[] }) {
  if ("node" in piece) return <>{piece.node}</>;
  if ("photos" in piece) {
    return (
      <div className="uk-a4__photos">
        {piece.photos.slice(from, to).map((p, i) => (
          <figure key={i}>
            <img src={p.src} alt="" />
            <figcaption>{p.caption}</figcaption>
          </figure>
        ))}
      </div>
    );
  }
  // Числа и суммы — вправо, статус — по центру, как в списках (§8.4; замечание 3 к b1.4).
  const align = (j: number) => (piece.plain ? undefined : alignOfTitle(piece.head[j] ?? ""));
  const nowrap = (j: number) => (!piece.plain && NOWRAP_TITLE.test(piece.head[j] ?? "")) || undefined;
  return (
    <table style={widths ? { tableLayout: "fixed" } : undefined}>
      <thead>
        <tr>
          {piece.head.map((h, j) => (
            <th key={j} data-align={align(j)} data-nowrap={nowrap(j)} style={widths ? { width: `${widths[j]}%` } : undefined}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {piece.table.slice(from, to).map((r, i) => (
          <tr key={from + i}>
            {r.map((v, j) => (
              <td key={j} data-align={align(j)} data-nowrap={nowrap(j)}>
                {v}
              </td>
            ))}
          </tr>
        ))}
        {piece.total && to > piece.table.length && (
          <tr className="uk-a4__total">
            {piece.total.map((v, j) => (
              <td key={j} data-align={align(j)}>
                {v}
              </td>
            ))}
          </tr>
        )}
      </tbody>
    </table>
  );
}

const PX_MM = 96 / 25.4;
/** Низ страницы — номер и название документа, мм. */
const FOOT_MM = 7;
/** Запас, мм: система печати округляет страницу вниз и может перенести строку текста иначе. */
const SPARE_MM = 4;

interface Layout {
  /** Для какого содержимого посчитано. */
  sig: string;
  /** `tall` — высота содержимого, px, если кусок выше страницы. */
  pages: { doc: number; spans: Span[]; tall?: number }[];
  /** Ширина столбцов каждой таблицы, %: одна на всех страницах. */
  widths: Map<string, number[]>;
}

/** Измерить сплошной лист в настоящем размере бумаги: закрепить столбцы, затем снять места строк. */
function measure(box: HTMLElement, docs: Piece[][], page: number): Omit<Layout, "sig"> {
  const widths: Layout["widths"] = new Map();
  const pages: Layout["pages"] = [];
  docs.forEach((pieces, d) => {
    const sheet = box.children[d];
    const units: SheetUnit[] = [];
    pieces.forEach((_, n) => {
      const el = sheet?.children[n];
      if (!(el instanceof HTMLTableElement)) return;
      const whole = el.getBoundingClientRect().width;
      const ths = [...el.querySelectorAll<HTMLElement>("th")];
      if (!whole) return;
      const w = ths.map((t) => (t.getBoundingClientRect().width / whole) * 100);
      widths.set(`${d}:${n}`, w);
      el.style.tableLayout = "fixed";
      ths.forEach((t, j) => (t.style.width = `${w[j]}%`));
    });
    pieces.forEach((p, n) => {
      const el = sheet?.children[n];
      if (!el) return;
      const glue = !("photos" in p) && p.glue === true;
      const add = (at: number, next: number, r: { top: number; bottom: number }, head: number, glued: boolean) => units.push({ piece: n, at, next, top: r.top, bottom: r.bottom, head, glue: glued });
      if ("table" in p) {
        const head = el.querySelector("thead")?.getBoundingClientRect();
        const rows = [...el.querySelectorAll("tbody > tr")];
        if (rows.length === 0) add(0, wholeOf(p), el.getBoundingClientRect(), 0, glue);
        rows.forEach((tr, i) => {
          const r = tr.getBoundingClientRect();
          add(i, i + 1, i === 0 && head ? { top: head.top, bottom: r.bottom } : r, head?.height ?? 0, i === 0 ? glue : i === p.table.length);
        });
      } else if ("photos" in p) {
        const figures = [...el.children];
        for (let i = 0; i < figures.length; i += PHOTOS_IN_ROW) {
          const row = figures.slice(i, i + PHOTOS_IN_ROW).map((f) => f.getBoundingClientRect());
          add(i, i + row.length, { top: row[0].top, bottom: Math.max(...row.map((r) => r.bottom)) }, 0, i === 0);
        }
      } else add(0, 1, el.getBoundingClientRect(), 0, glue);
    });
    for (const p of sheetPages(units, page)) {
      const tall = p[p.length - 1].bottom - p[0].top;
      pages.push({ doc: d, spans: spansOf(p), tall: tall > page ? tall : undefined });
    }
  });
  return { pages, widths };
}

/**
 * Документ страницами A4 — одна разбивка для предварительного просмотра, печати и PDF: сколько листов в просмотре,
 * столько и на бумаге. Строка таблицы не режется, шапка таблицы повторяется, внизу — «Страница 2 из 47».
 * `preview` — листы с полями, уменьшенные под окно; иначе — только содержимое, поля задаёт бумага печати.
 */
export function SheetPages({ docs, settings, storeName, storeLogo, storeLine, date, preview = false }: {
  docs: SheetDoc[];
  settings: SheetSettings;
  storeName: string;
  /** Логотип магазина (ADR-0089); нет — только название, без заглушки (замечание 19 к b1.3). */
  storeLogo?: string | null;
  /** «ИИН/БИН ____________ · г. [ГОРОД]». */
  storeLine: string;
  /** Дата внизу листа. */
  date: string;
  preview?: boolean;
}) {
  const land = settings.orientation === "landscape";
  const [w, h] = land ? [297, 210] : [210, 297];
  const [mt, mr, mb, ml] = MARGIN_MM[settings.margins];
  const high = h - mt - mb - 1;
  const pieces = docs.map((d) => piecesOf(d, settings, { name: storeName, logo: storeLogo, line: storeLine }, date));
  const sig = JSON.stringify([docs, settings, storeName, Boolean(storeLogo), storeLine]);
  const [layout, setLayout] = useState<(Layout & { docs: SheetDoc[]; pieces: Piece[][] }) | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const ready = layout?.sig === sig ? layout : null;
  // До показа: окно сразу рисует готовые страницы, а печать не уходит раньше них.
  useLayoutEffect(() => {
    if (!ready && box.current) setLayout({ sig, docs, pieces, ...measure(box.current, pieces, (high - FOOT_MM - SPARE_MM) * PX_MM) });
  });
  // Пока считается новая раскладка, остаются прежние листы: убрать их — просмотр прыгнул бы в начало.
  const shown = ready ? { ...ready, docs, pieces } : layout;
  const all = shown?.pages.length ?? 0;
  const count = useContext(PageCount);
  useEffect(() => {
    count(all);
    return () => count(0);
  }, [count, all]);
  const cls = `uk-a4 uk-a4--page${land ? " uk-a4--land" : ""}`;
  // Не внутри `body`: там действует масштаб экрана, и миллиметры были бы не миллиметрами.
  const measuring =
    !ready &&
    createPortal(
      <div ref={box} className="uk-paper-file uk-print-area--sheet" aria-hidden="true" style={{ width: `${w - ml - mr}mm` }}>
        {pieces.map((ps, d) => (
          <div key={d} className={cls}>
            {ps.map((p, n) => (
              <PieceView key={n} piece={p} from={0} to={wholeOf(p)} />
            ))}
          </div>
        ))}
      </div>,
      document.documentElement,
    );
  return (
    <>
      {measuring}
      {shown?.pages.map((p, i) => {
        // Ширина листа на бумаге — точно в мм: без неё macOS печатает на 6,7 % крупнее, на страницу входит 240 мм
        // вместо 257, и после каждого листа идёт лишняя страница (замер в «Печать и файлы на macOS»).
        const sheet = (
          <div key={i} className={cls} style={preview ? { width: `${w}mm`, minHeight: `${h}mm`, padding: `${mt}mm ${mr}mm ${mb + 1}mm ${ml}mm` } : { width: `${w - ml - mr}mm`, minHeight: `${high}mm` }}>
            {p.spans.map((s) => (
              <PieceView key={s.piece} piece={shown.pieces[p.doc][s.piece]} from={s.from} to={s.to} widths={shown.widths.get(`${p.doc}:${s.piece}`)} />
            ))}
            {all > 1 && (
              <div className="uk-a4__foot">
                <span>{shown.docs[p.doc].title}</span>
                <span>{tr("kit.page_of", { page: i + 1, pages: all })}</span>
              </div>
            )}
          </div>
        );
        return preview ? (
          <div key={i} className={`uk-a4-view${land ? " uk-a4-view--land" : ""}`} style={p.tall ? { height: `calc((${p.tall}px + ${h - high + FOOT_MM + SPARE_MM}mm) * var(--sheet-scale))` } : undefined}>
            {sheet}
          </div>
        ) : (
          sheet
        );
      })}
    </>
  );
}

function Seg<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  return (
    <div className="uk-sh__field">
      <span className="uk-sh__lbl">{label}</span>
      <div className="uk-seg2" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className="uk-seg2__opt" onClick={() => onChange(o.value)}>
            <span>{o.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
