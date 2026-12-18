import { SelectBox } from "./components";
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Icon, type IconName } from "./icons";
import { NumberField, numberError, parseNumber, type NumberRules } from "./number";
import { formatDateTime, formatMoney, phoneError, phoneText } from "./format";
import { alignOfTitle } from "./table";
import { MoneyValue, sheetRows } from "./xlsx";

/** Номер, дата и числа на печати — в одну строку: «№ 3» не разрывается (замечание 120 к b1.6). */
const NOWRAP = /^(№|Дата|Кол-во|Количество|Остаток|Цена|Сумма|В ценах продажи|Изменение|Статус)/;

/** Сегодня «дд.мм.гггг»: лист печатается сегодня — к дате добавляется время. */
function dmyNow(): string {
  const d = new Date();
  const p = (x: number) => String(x).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
}

/** Копии печати — целое от 1 до 99. */
const COPIES: NumberRules = { decimals: 0, min: 1, max: 99 };

export type ShareOutput = "print" | "save" | "wa";
export type ShareFile = "pdf" | "xlsx";

export interface ShareSettings {
  output: ShareOutput;
  file: ShareFile;
  fileName: string;
  copies: number;
  format: "A4" | "A5";
  orientation: "portrait" | "landscape";
  margins: "normal" | "narrow" | "binding";
  logo: boolean;
  signatures: boolean;
  /** Отмеченные части «Состава» (ключи `parts`). */
  parts: string[];
  phone: string;
}

/** Часть «Состава» документа: печатная форма, история, фото (макет Receipt, 04-share). */
export interface SharePart {
  key: string;
  label: string;
  /** «наш вид, с ценами продажи». */
  desc?: string;
  on?: boolean;
  /** Печатная форма: хотя бы одна остаётся отмеченной. */
  form?: boolean;
  /** Всегда в составе, флажок серый (макет Product: «Карточка — основные данные»). */
  locked?: boolean;
}

/** Поля листа, мм: сверху, справа, снизу, слева. */
const MARGIN_MM: Record<ShareSettings["margins"], [number, number, number, number]> = {
  normal: [20, 20, 20, 20],
  narrow: [10, 10, 10, 10],
  binding: [20, 10, 20, 30],
};

const MARGIN_HINT: Record<ShareSettings["margins"], string> = {
  normal: "20 мм со всех сторон",
  narrow: "10 мм со всех сторон — больше строк на листе",
  binding: "слева 30 мм, справа 10 мм, сверху и снизу 20 мм",
};

/**
 * «Поделиться» (макеты ReceiptList 05-share / 07-share-save, Receipt 04-share / 08-share-whatsapp):
 * слева вывод, состав и настройки, справа предварительный просмотр. Печать идёт через окно печати
 * системы — принтер выбирается там.
 */
export function ShareDialog({
  title,
  subtitle,
  defaultFileName,
  canExcel,
  whatsapp,
  phone,
  waMessage,
  parts,
  signatures,
  excelHint,
  also,
  preview,
  onDone,
  onClose,
}: {
  title: string;
  subtitle: string;
  /** Имя файла без расширения. */
  defaultFileName: string;
  canExcel: boolean;
  /** Кому в WhatsApp: «поставщику». Без него вывода WhatsApp нет. */
  whatsapp?: string;
  /** Номер WhatsApp из карточки (поставщика, покупателя) — подставляется в поле «Кому». */
  phone?: string;
  /** Текст сообщения WhatsApp: «Здравствуйте! Приход № 13 — [МАГАЗИН].» */
  waMessage?: string;
  parts?: SharePart[];
  /** Документ со строками для подписей «Сдал / Принял». */
  signatures?: boolean;
  /** Подсказка под «Сохранить как · Excel». */
  excelHint?: string;
  also?: { label: string; icon: IconName; onClick: () => void }[];
  /** Содержимое предварительного просмотра (лист `ShareSheet`). */
  preview: (s: ShareSettings) => ReactNode;
  onDone: (s: ShareSettings) => void;
  onClose: () => void;
}) {
  const id = useId();
  const [s, setS] = useState<ShareSettings>({
    output: "print",
    file: "pdf",
    fileName: defaultFileName,
    copies: 1,
    format: "A4",
    orientation: "portrait",
    margins: "normal",
    logo: true,
    signatures: Boolean(signatures),
    parts: (parts ?? []).filter((p) => p.on).map((p) => p.key),
    phone: phone ?? "",
  });
  const set = (p: Partial<ShareSettings>) => setS((x) => ({ ...x, ...p }));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const excel = s.output === "save" && s.file === "xlsx";
  const ext = excel ? ".xlsx" : ".pdf";
  const fileName = `${s.fileName.trim()}${ext}`;
  // Имя файла без расширения: пусто и знаки / \ : * ? " < > | — ошибка; копии 1–99 — ошибка, а не молчаливая правка
  // (замечания 18, 21 к b1.3).
  const nameError = s.output !== "save" ? null : !s.fileName.trim() ? "Введите имя файла" : /[/\\:*?"<>|]/.test(s.fileName) ? "Имя файла не должно содержать знаки / \\ : * ? \" < > |" : null;
  const [copiesText, setCopiesText] = useState("1");
  // Предпросмотр на узком окне: лист уменьшается под ширину области, а не обрезается (замечание 122 к b1.6).
  const prevRef = useRef<HTMLDivElement>(null);
  const [prevZoom, setPrevZoom] = useState(1);
  useLayoutEffect(() => {
    const box = prevRef.current?.parentElement;
    if (!box || typeof ResizeObserver === "undefined") return;
    const fit = () => {
      // Лист A4 — постоянной ширины (560 px, альбомный — 680 px) плюс поля области; Excel прокручивается.
      const sheet = prevRef.current?.querySelector<HTMLElement>(".uk-a4");
      const need = sheet ? (sheet.classList.contains("uk-a4--land") ? 680 : 560) + 36 : 0;
      setPrevZoom((z) => {
        const next = need ? Math.min(1, box.clientWidth / need) : 1;
        return Math.abs(next - z) > 0.01 ? next : z;
      });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  }, [s.orientation, s.output, s.file]);
  const copiesError = s.output === "print" ? numberError(copiesText, COPIES) : null;
  const phoneErr = s.output === "wa" ? (s.phone.trim() ? phoneError(s.phone) : "Введите номер") : null;
  const blocked = Boolean(nameError || copiesError || phoneErr);
  const okLabel = s.output === "print" ? "Печать" : s.output === "wa" ? "Отправить" : excel ? "Сохранить Excel" : "Сохранить PDF";
  const outs: { value: ShareOutput; label: string; icon: IconName }[] = [
    { value: "print", label: "Печать", icon: "print" },
    { value: "save", label: "Сохранить как", icon: "file" },
  ];
  if (whatsapp) outs.push({ value: "wa", label: "WhatsApp", icon: "whatsapp" });
  const togglePart = (p: SharePart, on: boolean) => {
    const next = on ? [...s.parts, p.key] : s.parts.filter((k) => k !== p.key);
    const forms = (parts ?? []).filter((x) => x.form).map((x) => x.key);
    if (p.form && !next.some((k) => forms.includes(k))) return;
    set({ parts: next });
  };

  return (
    <div className="uk-sh-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="uk-sh" role="dialog" aria-modal="true" aria-labelledby={id}>
        <div className="uk-sh__side">
          <header className="uk-sh__head">
            <span className="uk-sh__doc" aria-hidden="true">
              <Icon name="doc" size={20} strokeWidth={2} />
            </span>
            <span className="uk-sh__titles">
              <b id={id}>{title}</b>
              <span>{subtitle}</span>
            </span>
            <button type="button" className="uk-sh__close" aria-label="Закрыть" onClick={onClose}>
              ×
            </button>
          </header>
          <div className="uk-sh__body">
            <Seg label="Вывод" value={s.output} onChange={(v) => set({ output: v })} options={outs} />
            {parts && parts.length > 0 && (
              <div className="uk-sh__field">
                <span className="uk-sh__lbl">Состав</span>
                {parts.map((p) => (
                  <label key={p.key} className="uk-sh__check uk-sh__check--two">
                    <input type="checkbox" checked={s.parts.includes(p.key)} disabled={p.locked} onChange={(e) => togglePart(p, e.target.checked)} />
                    <span>
                      <b>{p.label}</b>
                      {p.desc && <small>{p.desc}</small>}
                    </span>
                  </label>
                ))}
              </div>
            )}
            <div className="uk-sh__set">
              {s.output === "print" && (
                <>
                  <Field label="Принтер">
                    {(fid) => (
                      <span id={fid} className="uk-sh__input uk-sh__fixed" title="Принтер выбирается в окне печати системы">
                        Выбирается в окне печати системы
                      </span>
                    )}
                  </Field>
                  <div className="uk-sh__two">
                    <Field label="Копии">
                      {(fid) => (
                        <NumberField
                          id={fid}
                          className="uk-sh__input"
                          rules={COPIES}
                          value={copiesText}
                          onChange={(v) => {
                            setCopiesText(v);
                            const n = parseNumber(v, COPIES);
                            if (n !== null) set({ copies: n });
                          }}
                        />
                      )}
                    </Field>
                    <FormatField value={s.format} onChange={(v) => set({ format: v })} />
                  </div>
                </>
              )}
              {s.output === "save" && (
                <>
                  {canExcel && (
                    <Seg
                      label="Тип файла"
                      value={s.file}
                      onChange={(v) => set({ file: v })}
                      options={[
                        { value: "pdf" as const, label: "PDF" },
                        { value: "xlsx" as const, label: "Excel" },
                      ]}
                    />
                  )}
                  <Field label="Имя файла">
                    {(fid) => (
                      <span className={nameError ? "uk-numf uk-numf--err" : "uk-numf"}>
                        <span className="uk-sh__name">
                          <input id={fid} className="uk-sh__input" autoComplete="off" spellCheck={false} aria-invalid={nameError ? true : undefined} value={s.fileName} onChange={(e) => set({ fileName: e.target.value })} />
                          <span className="uk-sh__ext">{ext}</span>
                        </span>
                        {nameError && (
                          <span className="uk-numf__err" role="alert">
                            {nameError}
                          </span>
                        )}
                      </span>
                    )}
                  </Field>
                  {!excel && <FormatField value={s.format} onChange={(v) => set({ format: v })} />}
                </>
              )}
              {s.output === "wa" && (
                <>
                  <Field label={`Кому — номер WhatsApp ${whatsapp ?? ""}`}>
                    {(fid) => (
                      <span className={phoneErr && s.phone ? "uk-numf uk-numf--err" : "uk-numf"}>
                        <input id={fid} className="uk-sh__input" type="tel" inputMode="tel" autoComplete="off" placeholder="+7 7__ ___ __ __" aria-invalid={phoneErr && s.phone ? true : undefined} value={s.phone} onChange={(e) => set({ phone: phoneText(e.target.value) })} />
                        {phoneErr && s.phone && (
                          <span className="uk-numf__err" role="alert">
                            {phoneErr}
                          </span>
                        )}
                      </span>
                    )}
                  </Field>
                  <span className="uk-sh__hint">Уйдёт файлом PDF с коротким сообщением.</span>
                </>
              )}
              {!excel && (
                <>
                  <Seg
                    label="Ориентация"
                    value={s.orientation}
                    onChange={(v) => set({ orientation: v })}
                    options={[
                      { value: "portrait" as const, label: "Книжная" },
                      { value: "landscape" as const, label: "Альбомная" },
                    ]}
                  />
                  <Seg
                    label="Поля"
                    value={s.margins}
                    onChange={(v) => set({ margins: v })}
                    options={[
                      { value: "normal" as const, label: "Обычные" },
                      { value: "narrow" as const, label: "Узкие" },
                      { value: "binding" as const, label: "Для подшивки" },
                    ]}
                  />
                  <span className="uk-sh__hint">{MARGIN_HINT[s.margins]}</span>
                  {/* «Логотип и реквизиты магазина» скрыта, пока в «Компании» нельзя задать логотип и печать реквизитов
                      (замечание 124 к b1.6): название магазина на листе есть всегда. */}
                  {signatures && <Check label="Строки для подписей" checked={s.signatures} onChange={(v) => set({ signatures: v })} />}
                </>
              )}
              {excel && <span className="uk-sh__hint">{excelHint ?? "Столбцы и порядок — как сейчас в таблице (⚙)."}</span>}
            </div>
            {also && also.length > 0 && (
              <div className="uk-sh__also">
                <span className="uk-sh__lbl">Также</span>
                {also.map((a) => (
                  <button key={a.label} type="button" className="uk-sh__also-btn" onClick={a.onClick}>
                    <Icon name={a.icon} size={20} strokeWidth={2} />
                    {a.label} ›
                  </button>
                ))}
              </div>
            )}
          </div>
          <footer className="uk-sh__foot">
            <button type="button" className="uk-sh__cancel" onClick={onClose}>
              Отмена
            </button>
            {/* Кнопка не гаснет — как в остальных формах: с ошибкой нажатие ведёт к полю с ошибкой (замечание 123 к b1.6). */}
            <button
              type="button"
              className="uk-sh__ok"
              onClick={(e) => {
                if (blocked) {
                  e.currentTarget.closest(".uk-sh")?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
                  return;
                }
                onDone({ ...s, fileName });
              }}
            >
              {okLabel}
            </button>
          </footer>
        </div>
        <div className="uk-sh__right">
          <span className="uk-sh__prev-title">Предпросмотр</span>
          {/* Лист вписывается в ширину окна целиком — уменьшается, а не обрезается (замечание 122 к b1.6). */}
          <div className="uk-sh__prev" aria-label="Предпросмотр" ref={prevRef} style={prevZoom < 1 ? ({ zoom: prevZoom } as CSSProperties) : undefined}>
            {s.output === "wa" && (
              <div className="uk-wa">
                <div className="uk-wa__bub">
                  <div className="uk-wa__att">
                    <Icon name="file" size={20} strokeWidth={2} />
                    <span>
                      <b>{s.fileName}.pdf</b>
                      <br />1 стр.
                    </span>
                  </div>
                  {waMessage && <span>{waMessage}</span>}
                </div>
              </div>
            )}
            {preview(s)}
          </div>
        </div>
      </section>
    </div>
  );
}

/**
 * Лист A4 предварительного просмотра (макет): шапка с логотипом и реквизитами, заголовок, подзаголовок,
 * таблица, строки подписей, дата внизу. В Excel — лист таблицы с буквами столбцов.
 */
export function ShareSheet({
  settings,
  storeName,
  storeLine,
  title,
  subtitle,
  head,
  rows,
  date,
  sheetName,
  extra,
  total,
  mark,
  summary,
  stamp,
}: {
  settings: ShareSettings;
  storeName: string;
  /** «ИИН/БИН ____________ · г. [ГОРОД]». */
  storeLine: string;
  title: string;
  subtitle: string;
  head: string[];
  rows: string[][];
  /** Дата внизу листа. */
  date: string;
  /** Имя листа Excel. */
  sheetName?: string;
  /** Отмеченные части «Состава» после основной таблицы: «История изменений». */
  extra?: { title: string; head: string[]; rows: string[][] }[];
  /** Строка «Итого» под таблицей (замечание 55 к b1.2). */
  total?: string[];
  /** Итоги строкой под таблицей: «В ценах продажи: … · Наценка: …» (замечание 59 к b1.6). */
  summary?: string;
  /** Отметка рядом с заголовком: «Черновик». */
  mark?: string;
  /** Печать списка: «… · напечатано 18.12.2026, 13:12» под заголовком вместо даты внизу (замечание 120 к b1.6). */
  stamp?: boolean;
}) {
  const page = useRef<HTMLDivElement>(null);
  const [padding, setPadding] = useState<string | undefined>(undefined);
  const excel = settings.output === "save" && settings.file === "xlsx";
  useLayoutEffect(() => {
    const el = page.current;
    if (!el) return;
    // Поля листа в масштабе просмотра: миллиметры × (ширина листа на экране / ширина листа в мм).
    const k = el.offsetWidth / (settings.orientation === "landscape" ? 297 : 210);
    setPadding(MARGIN_MM[settings.margins].map((m) => `${Math.round(m * k)}px`).join(" "));
  }, [settings.margins, settings.orientation, excel]);
  if (excel) {
    const letters = "ABCDEFGHIJKL";
    return (
      <div className="uk-xl">
        <div className="uk-xl__name">Лист «{sheetName ?? title}»</div>
        <table>
          <tbody>
            <tr>
              <th />
              {head.map((_, i) => (
                <th key={i}>{letters[i]}</th>
              ))}
            </tr>
            <tr>
              <td className="uk-xl__n">1</td>
              <td colSpan={Math.max(1, head.length)}>
                <b>{title}</b>
                {subtitle ? ` · ${subtitle}` : ""}
              </td>
            </tr>
            <tr>
              <td className="uk-xl__n">2</td>
              {head.map((h) => (
                <td key={h}>
                  <b>{h}</b>
                </td>
              ))}
            </tr>
            {/* Как в файле: суммы и строка «Итого» (замечание 13 к b1.4). */}
            {sheetRows(head, total ? [...rows, total] : rows).map((r, i) => (
              <tr key={i}>
                <td className="uk-xl__n">{i + 3}</td>
                {r.map((v, j) => (
                  <td key={j} style={{ textAlign: alignOfTitle(head[j] ?? "") === "right" ? "right" : undefined }}>
                    {v instanceof MoneyValue ? formatMoney(Math.round(v.tenge * 100)) : v === null ? "" : typeof v === "object" ? formatMoney(Math.round(v.tenge * 100)) : String(v)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <div ref={page} className={`uk-a4${settings.orientation === "landscape" ? " uk-a4--land" : ""}`} style={padding ? { padding } : undefined}>
      {settings.logo && (
        <div className="uk-a4__hd">
          {/* Логотипа у магазина нет — только название, без заглушки (замечание 19 к b1.3). */}
          <span>
            <b>{storeName}</b>
            <br />
            {storeLine}
          </span>
        </div>
      )}
      <h3>
        {title}
        {mark && <span className="uk-a4__mark">{mark}</span>}
      </h3>
      <div className="uk-a4__sub">{stamp ? `${subtitle} · напечатано ${formatDateTime(new Date().toISOString())}` : subtitle}</div>
      {rows.length > 0 ? (
        <table>
          <tbody>
            <tr>
              {head.map((h) => (
                <th key={h} data-align={alignOfTitle(h)} data-nowrap={NOWRAP.test(h) || undefined}>
                  {h}
                </th>
              ))}
            </tr>
            {/* Числа и суммы — вправо, статус — по центру, как в списках (§8.4; замечание 3 к b1.4). */}
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((v, j) => (
                  <td key={j} data-align={alignOfTitle(head[j] ?? "")} data-nowrap={NOWRAP.test(head[j] ?? "") || undefined}>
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
        <p className="uk-a4__sub">Нет строк</p>
      )}
      {summary && rows.length > 0 && <p className="uk-a4__summary">{summary}</p>}
      {extra?.map((t) => (
        <div key={t.title}>
          <h4 className="uk-a4__h4">{t.title}</h4>
          <table>
            <tbody>
              <tr>
                {t.head.map((h) => (
                  <th key={h}>{h}</th>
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
          <span>Сдал ____________ / ____________</span>
          <span>Принял ____________ / ____________</span>
        </div>
      )}
      {/* Дата и время печати — видно на бумаге (замечание 99 к b1.6). */}
      <div className="uk-a4__date" hidden={stamp}>Дата печати: {date === dmyNow() ? formatDateTime(new Date().toISOString()) : date}</div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="uk-sh__field">
      <label htmlFor={id} className="uk-sh__lbl">
        {label}
      </label>
      {children(id)}
    </div>
  );
}

function FormatField({ value, onChange }: { value: "A4" | "A5"; onChange: (v: "A4" | "A5") => void }) {
  return (
    <Field label="Формат">
      {(fid) => (
        <SelectBox id={fid} className="uk-sh__input" value={value} onChange={(e) => onChange(e.target.value as "A4" | "A5")}>
          <option value="A4">А4</option>
          <option value="A5">А5</option>
        </SelectBox>
      )}
    </Field>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="uk-sh__check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

function Seg<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: { value: T; label: string; icon?: IconName }[] }) {
  return (
    <div className="uk-sh__field">
      <span className="uk-sh__lbl">{label}</span>
      <div className="uk-seg2" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className="uk-seg2__opt" onClick={() => onChange(o.value)}>
            {o.icon && <Icon name={o.icon} size={18} strokeWidth={2} />}
            <span>{o.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
