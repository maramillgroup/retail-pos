import { Button } from "./components";
import { rememberShareAnchor } from "./native";
import { useBackdropClose } from "./backdrop";
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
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
          <span className="uk-sh__prev-title">{tr("kit.preview")}</span>
          {/* Лист вписывается в ширину окна целиком — уменьшается, а не обрезается (замечание 122 к b1.6). */}
          <div className="uk-sh__prev" role="group" aria-label={tr("kit.preview")} ref={prevRef} style={prevZoom < 1 ? ({ zoom: prevZoom } as CSSProperties) : undefined}>
            {preview(choice)}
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
              {phone ? tr("kit.continue") : OUTPUTS.find((o) => o.value === output)?.label}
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

/**
 * Лист A4 предварительного просмотра (макет): шапка с логотипом и реквизитами, заголовок, подзаголовок,
 * таблица, строки подписей, дата внизу.
 */
export function ShareSheet({
  settings,
  storeName,
  storeLogo,
  storeLine,
  title,
  subtitle,
  head,
  rows,
  date,
  extra,
  official,
  photos,
  total,
  mark,
  summary,
  stamp,
  act,
}: {
  settings: SheetSettings;
  storeName: string;
  /** Логотип магазина (ADR-0089); нет — только название, без заглушки (замечание 19 к b1.3). */
  storeLogo?: string | null;
  /** «ИИН/БИН ____________ · г. [ГОРОД]». */
  storeLine: string;
  title: string;
  subtitle: string;
  head: string[];
  rows: string[][];
  /** Дата внизу листа. */
  date: string;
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
}) {
  const page = useRef<HTMLDivElement>(null);
  const [padding, setPadding] = useState<string | undefined>(undefined);
  useLayoutEffect(() => {
    const el = page.current;
    if (!el) return;
    // Поля листа в масштабе просмотра: миллиметры × (ширина листа на экране / ширина листа в мм).
    const k = el.offsetWidth / (settings.orientation === "landscape" ? 297 : 210);
    setPadding(MARGIN_MM[settings.margins].map((m) => `${Math.round(m * k)}px`).join(" "));
  }, [settings.margins, settings.orientation]);
  return (
    <div ref={page} className={`uk-a4${settings.orientation === "landscape" ? " uk-a4--land" : ""}`} style={padding ? { padding } : undefined}>
      {settings.logo && (
        <div className="uk-a4__hd">
          {storeLogo && <img className="uk-a4__logo" src={storeLogo} alt="" />}
          <span>
            <b>{storeName}</b>
            <br />
            {storeLine}
          </span>
        </div>
      )}
      {official && <div className="uk-a4__official">{official}</div>}
      {act && (
        <div className="uk-a4__approve">
          <b>{tr("kit.approve")}</b>
          <span>{tr("kit.approve_sign")}</span>
          <span>{tr("kit.approve_date")}</span>
        </div>
      )}
      <h3>
        {title}
        {mark && <span className="uk-a4__mark">{mark}</span>}
      </h3>
      <div className="uk-a4__sub">{stamp ? tr("kit.printed_at", { subtitle, toISOString: formatDateTime(new Date().toISOString()) }) : subtitle}</div>
      {act && <p className="uk-a4__act">{act}</p>}
      {photos ? (
        <div className="uk-a4__photos">
          {photos.map((p, i) => (
            <figure key={i}>
              <img src={p.src} alt="" />
              <figcaption>{p.caption}</figcaption>
            </figure>
          ))}
        </div>
      ) : rows.length > 0 ? (
        <table>
          <tbody>
            <tr>
              {head.map((h, j) => (
                <th key={j} data-align={alignOfTitle(h)} data-nowrap={NOWRAP_TITLE.test(h) || undefined}>
                  {h}
                </th>
              ))}
            </tr>
            {/* Числа и суммы — вправо, статус — по центру, как в списках (§8.4; замечание 3 к b1.4). */}
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((v, j) => (
                  <td key={j} data-align={alignOfTitle(head[j] ?? "")} data-nowrap={NOWRAP_TITLE.test(head[j] ?? "") || undefined}>
                    {v}
                  </td>
                ))}
              </tr>
            ))}
            {total && (
              <tr className="uk-a4__total">
                {total.map((v, j) => (
                  <td key={j} data-align={alignOfTitle(head[j] ?? "")}>
                    {v}
                  </td>
                ))}
              </tr>
            )}
          </tbody>
        </table>
      ) : (
        <p className="uk-a4__sub">{tr("kit.no_rows")}</p>
      )}
      {summary && rows.length > 0 && <p className="uk-a4__summary">{summary}</p>}
      {extra?.map((t) => (
        <div key={t.title}>
          <h4 className="uk-a4__h4">{t.title}</h4>
          <table>
            <tbody>
              <tr>
                {t.head.map((h, j) => (
                  <th key={j}>{h}</th>
                ))}
              </tr>
              {t.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((v, j) => (
                    <td key={j}>{v}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {settings.signatures && (
        <div className="uk-a4__sign">
          {act ? (
            <>
              <span>{tr("kit.commission_head")}</span>
              <span>{tr("kit.commission_member")}</span>
              <span>{tr("kit.commission_member")}</span>
            </>
          ) : (
            <>
              <span>{tr("kit.handed_over")}</span>
              <span>{tr("kit.accepted")}</span>
            </>
          )}
        </div>
      )}
      {/* Дата и время печати — видно на бумаге (замечание 99 к b1.6). */}
      <div className="uk-a4__date" hidden={stamp}>{tr("kit.print_date")} {date === dmyNow() ? formatDateTime(new Date().toISOString()) : date}</div>
    </div>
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
