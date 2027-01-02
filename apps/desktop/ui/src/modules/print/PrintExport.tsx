import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ChoiceTile,
  ConfirmDialog,
  ExcelSheet,
  PaperGrid,
  PrintExportDialog,
  Segmented,
  SheetPages,
  Stepper,
  XLSX_MIME,
  buildXlsxBook,
  labelPaper,
  outputFile,
  outputSheet,
  plural,
  usePhone,
  printNoFile,
  printPage,
  sheetOrientation,
  sheetPaper,
  tableSheet,
  todayIso,
  dmy,
  type Cell,
  type PrintChoice,
  type PrintFormOption,
  type PrintPartOption,
  type SheetDoc,
  type SheetSettings,
  type XlsxSheet,
} from "@retail/ui-kit";
import { api, type Badge, type CompanyView, type LabelItem, type LocationView, type PrintSettings } from "../../api/client";
import { ActionConfirm } from "../../app/security";
import { PrintArea } from "../../app/PrintArea";
import { showNotice } from "../../app/notice";
import { prefs } from "../../app/prefs";
import { placeOf } from "../history/model";
import { tr, trForms } from "../../i18n";
import { usePhotos } from "../stock/receipt/photos";
import { BadgeView, LabelView, PlaceLabelView } from "../stock/labels/LabelView";
import { LABEL_KINDS, PLACE_KINDS, fieldsOf, fitsPaper, kindOf, paperTitle, priceMode, printedOn, sheetFor, type LabelKindKey, type PlaceKindKey, type SheetFormat } from "../stock/labels/kinds";
import { DEFAULT_PRINT, labelCount, labelKey, labelQty, labelRows, safeFileName, sentText, type LabelDoc } from "./model";

/**
 * Окно «Печать и экспорт» программы (макет «Печать и экспорт», ADR-0049): списки, документы и карточки отдают сюда
 * только данные — формы, части и этикетки. Листы, книгу Excel, печать, отметку в истории документа и запись в журнал
 * действий делает эта деталь.
 */

/** Печать без системного окна: иначе не видно, ушло ли задание (ADR-0031 п. 1, замечание 1018). */
const sayPrinted = (printer: string | null | undefined) => {
  const text = sentText(printer);
  if (text) showNotice(text);
};

export interface PrintTable {
  head: string[];
  /** Ячейки, как на экране. */
  rows: string[][];
  /** Ячейки для Excel, если текста с экрана мало; иначе числа, суммы и даты берутся из текста. */
  cells?: Cell[][];
  /** Строка «Итого» с экрана. */
  total?: string[];
  /** Какие строки входят в «Итого» (черновики — нет). */
  counted?: boolean[];
  /** Строка под таблицей. */
  summary?: string;
}

export interface PrintForm {
  key: string;
  title: string;
  desc?: string;
  /** Имя листа в книге Excel. */
  name: string;
  /** Заголовок и подзаголовок листа. */
  heading: string;
  subtitle: string;
  table: PrintTable;
  fileName: string;
  /** Утверждённая форма: «Приложение к приказу …». */
  official?: string;
  /** Отметка рядом с заголовком: «Черновик». */
  mark?: string;
  /** Есть строки «Сдал / Принял» (если включены в настройках). */
  sign?: boolean;
  /** Акт комиссии: текст акта; над заголовком — «Утверждаю», внизу — подписи комиссии. */
  act?: string;
  /** Список: «напечатано …» под заголовком. */
  stamp?: boolean;
}

/** Форма на ленте чекового принтера: чек, копия, Z-отчёт. */
export interface TapeForm {
  key: string;
  title: string;
  desc?: string;
  fileName: string;
  tape: ReactNode;
}

export interface PrintPart {
  key: string;
  label: string;
  desc?: string;
  on?: boolean;
  locked?: boolean;
  /** Заголовок части на бумаге и имя листа Excel. */
  title: string;
  table?: PrintTable;
  photos?: { id: string; caption: string }[];
}

export type LabelSource =
  | { kind: "goods"; load: () => Promise<LabelDoc[]>; /** Из документа: количество — по документу. */ byDoc: boolean; /** Почему печатать нечего. */ disabled?: string }
  | { kind: "places"; places: LocationView[]; onPrinted?: () => void }
  /** Бейджи: каждая печать выпускает новые коды, прежние сразу отключаются (ADR-0050). */
  | { kind: "badges"; people: { id: string; name: string; position: string }[]; onIssued?: () => void };

/** Готовый лист без таблицы: табличка с QR-кодом для кассы. Файлом — только PDF. */
export interface PosterForm {
  key: string;
  title: string;
  desc?: string;
  fileName: string;
  size: "A4" | "A5";
  poster: ReactNode;
}

type Form = PrintForm | TapeForm | PosterForm;
const isTape = (f: Form): f is TapeForm => "tape" in f;
const isPoster = (f: Form): f is PosterForm => "poster" in f;

const LABELS = "labels";
const NO_PARTS: PrintPart[] = [];
/** Сколько этикеток и листов наклеек в просмотре сразу. */
const LABELS_STEP = 24;
const LABEL_SHEETS_STEP = 3;
const CONFIRM_FROM = 200;
/** На образце до подтверждения — штрихкод-заглушка: настоящий код ещё не создан. */
const SAMPLE_CODE = "0000000000";
const FORMS: [string, string, string] = trForms("labels.label_forms");
const COLUMNS: [string, string, string] = trForms("print.column_forms");
const PAGE_MARGIN: Record<string, string> = { normal: "20mm", narrow: "10mm", binding: "20mm 10mm 20mm 30mm" };

/**
 * Размер листа и поля для окна печати Windows и браузера. Не тегом `<style>`: в окне программы он не действует
 * (замечание 822), и альбомный лист печатался бы на книжной странице.
 */
function PageRule({ css }: { css: string }) {
  useLayoutEffect(() => {
    const rule = typeof CSSStyleSheet === "function" && "replaceSync" in CSSStyleSheet.prototype && "adoptedStyleSheets" in document ? new CSSStyleSheet() : null;
    if (!rule) return;
    rule.replaceSync(css);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, rule];
    return () => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== rule);
    };
  }, [css]);
  return null;
}

/** Образцы в просмотре — все, но порциями: следующие добавляются, когда до них долистали. */
function Portions({ items, step }: { items: ReactNode[]; step: number }) {
  const [shown, setShown] = useState(step);
  const end = useRef<HTMLSpanElement>(null);
  const more = shown < items.length;
  useEffect(() => {
    const el = end.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setShown((n) => n + step), { rootMargin: "50%" });
    io.observe(el);
    return () => io.disconnect();
  }, [shown, step, more]);
  return (
    <>
      {items.slice(0, shown)}
      {more && <span ref={end} className="uk-sh__more" />}
    </>
  );
}

/** Форма списка: таблица как на экране или выбранные строки. */
export function listForm(f: { title: string; subtitle: string; selected: boolean; table: PrintTable; fileName: string; name?: string }): PrintForm {
  return {
    key: "table",
    title: f.selected ? tr("print.table_selected") : tr("print.table_screen"),
    desc: tr("print.table_hint", { rows: f.table.rows.length, columns: f.table.head.length }),
    name: f.name ?? f.title,
    heading: f.title,
    subtitle: f.subtitle,
    table: f.table,
    fileName: f.fileName,
    stamp: true,
  };
}

export function PrintExport({
  session,
  storeName,
  title,
  subtitle,
  forms,
  parts = NO_PARTS,
  card = false,
  labels,
  initial,
  doc,
  auto = false,
  onError,
  onPrinted,
  onClose,
}: {
  session: string;
  storeName: string;
  title: string;
  subtitle: string;
  forms: Form[];
  parts?: PrintPart[];
  /** Карточка: части — на одном листе с основными данными; у документа — отдельными листами. */
  card?: boolean;
  labels?: LabelSource;
  /** Открыть сразу на этикетках. */
  initial?: "labels";
  /** Документ с несколькими формами: какая отмечена сразу — из «Настройки › Печать». */
  doc?: "receipt" | "inventory" | "shift";
  /** Печатать этикетки сразу, без окна; нет принтера или бумага не та — окно откроется. */
  auto?: boolean;
  onError: (message: string) => void;
  /** Этикетки напечатаны и отмечены в документе; чек вышел на ленту. */
  onPrinted?: () => void;
  onClose: () => void;
}) {
  const phone = usePhone() !== null;
  const [settings, setSettings] = useState<PrintSettings | null>(null);
  const [company, setCompany] = useState<CompanyView | null>(null);
  const [saved, setSaved] = useState<Partial<Record<string, string[]>>>({});
  const [docs, setDocs] = useState<LabelDoc[] | null>(null);
  const [kindKey, setKind] = useState<LabelKindKey | null>(null);
  const [placeKey, setPlaceKind] = useState<PlaceKindKey | null>(null);
  const [each, setEach] = useState(false);
  /** Количество, исправленное вручную (замечание 472), и строки, где набрано неверное число. */
  const [own, setOwn] = useState<Record<string, number>>({});
  const [preset, setPreset] = useState(0);
  const [badQty, setBadQty] = useState<Record<string, boolean>>({});
  const [asking, setAsking] = useState<PrintChoice | null>(null);
  const [job, setJob] = useState<PrintChoice | null>(null);
  const [issued, setIssued] = useState<Badge[] | null>(null);
  const [silent, setSilent] = useState(auto);
  const cb = useRef({ onError, onPrinted, onClose, labels });
  cb.current = { onError, onPrinted, onClose, labels };
  const goods = labels?.kind === "goods" && !labels.disabled;

  useEffect(() => {
    let live = true;
    const fail = (e: unknown) => {
      if (!live) return;
      cb.current.onError(e instanceof Error ? e.message : tr("labels.load_failed"));
      setSilent(false);
    };
    api.printSettings(session).then((s) => live && setSettings(s)).catch(() => live && setSettings(DEFAULT_PRINT));
    api.company(session).then((c) => live && setCompany(c)).catch(() => undefined);
    const src = cb.current.labels;
    if (goods && src?.kind === "goods") {
      api.labelFields(session).then((l) => live && setSaved(Object.fromEntries(l.map((s) => [s.kind, s.fields])))).catch(() => undefined);
      src.load().then((d) => live && setDocs(d)).catch(fail);
    }
    return () => {
      live = false;
    };
  }, [session, goods]);

  const photoIds = useMemo(() => parts.flatMap((p) => p.photos?.map((x) => x.id) ?? []), [parts]);
  const urls = usePhotos(session, photoIds);
  const urlOf = (id: string) => urls[photoIds.indexOf(id)] ?? null;

  const set = settings ?? DEFAULT_PRINT;
  const paper = prefs.labelPaper();
  const printer = prefs.labelPrinter();

  // Вид: выбранный в окне, у переоценки со скидкой и товаров акции — «Акция», иначе из настроек; не подошёл к бумаге — первый подходящий.
  const items = docs?.flatMap((d) => d.items) ?? [];
  const promo = items.some((i) => i.old_price !== null) || (items.length > 0 && items.every((i) => i.promo_price !== undefined));
  const wanted = kindOf(kindKey ?? (promo ? "promo" : (set.label_kind as LabelKindKey)));
  const kind = printedOn(wanted, LABEL_KINDS, paper);
  const wantedPlace = PLACE_KINDS.find((k) => k.key === (placeKey ?? set.place_kind)) ?? PLACE_KINDS[0];
  const placeKind = printedOn(wantedPlace, PLACE_KINDS, paper);
  const badges = labels?.kind === "badges";
  const size = badges ? PLACE_KINDS[0] : labels?.kind === "places" ? placeKind : kind;
  const sizeFits = fitsPaper(size, paper);
  const sheet = paper.startsWith("a4") ? sheetFor(size) : null;
  const fields = fieldsOf(kind, saved, set.label_shop);
  const mode = priceMode(kind, fields, set.label_price);
  const chosen = useMemo(() => labelQty(docs ?? [], each, own), [docs, each, own]);
  const total = labels?.kind === "badges" ? labels.people.length : labels?.kind === "places" ? labels.places.length : labelCount(chosen);

  const labelNodes = (frame: boolean): ReactNode[] => {
    if (labels?.kind === "badges") {
      if (issued) return issued.map((b) => <BadgeView key={b.user_id} badge={b} frame={frame} />);
      return labels.people.map((p) => <BadgeView key={p.id} badge={{ shop: storeName, name: p.name, position: p.position, code: SAMPLE_CODE }} frame={frame} />);
    }
    if (labels?.kind === "places") {
      return labels.places.map((p) => <PlaceLabelView key={p.id} place={p} kind={placeKind} desc={set.place_desc} barcode={set.place_barcode} frame={frame} />);
    }
    const rows: LabelItem[] = labelRows(chosen);
    return rows.map((r, i) => <LabelView key={i} item={r} kind={kind} fields={fields} mode={mode} storeName={storeName} frame={frame} />);
  };

  /** Листы наклеек A4: у каждого — свой отступ сверху, иначе со второго листа этикетки сползают с наклеек. */
  const labelSheets = (s: SheetFormat): ReactNode[] => {
    const all = labelNodes(false);
    const per = s.cols * s.rows;
    return Array.from({ length: Math.ceil(all.length / per) }, (_, n) => (
      <PaperGrid key={n} className="uk-lbls-sheet" cols={s.cols} w={s.w} h={s.h} top={s.top}>
        {all.slice(n * per, (n + 1) * per).map((x, i) => (
          <span key={i} className="uk-lbls-sheet__cell">
            {x}
          </span>
        ))}
      </PaperGrid>
    ));
  };

  const options: PrintFormOption[] = forms.map((f) => ({ key: f.key, title: f.title, desc: f.desc, kind: isTape(f) || isPoster(f) ? "tape" : "sheet" }));
  if (labels) {
    options.push(
      labels.kind === "badges"
        ? { key: LABELS, title: tr("print.badges"), desc: tr("print.badges_hint"), kind: "labels", printOnly: true }
        : labels.kind === "places"
        ? { key: LABELS, title: tr("print.place_labels"), desc: tr("print.place_labels_hint"), kind: "labels" }
        : { key: LABELS, title: tr("print.goods_labels"), desc: tr("print.goods_labels_hint"), kind: "labels", disabled: labels.disabled },
    );
  }
  const formOf = (c: PrintChoice): Form | undefined => forms.find((f) => f.key === c.form);
  const partsOf = (c: PrintChoice) => parts.filter((p) => c.parts.includes(p.key) && (p.table || p.photos));

  const look = (f: PrintForm, c: PrintChoice): SheetSettings => ({
    orientation: sheetOrientation(Math.max(f.table.head.length, ...partsOf(c).map((p) => p.table?.head.length ?? 0))),
    margins: set.margins as SheetSettings["margins"],
    // Унифицированная форма (З-1, ИНВ-18) без организации и подписей недействительна (замечание 585).
    logo: set.logo || f.official !== undefined,
    signatures: (set.signatures || f.official !== undefined) && f.sign === true,
  });
  const storeLine = [company?.legal_name ?? "", company?.tax_id ? tr("print.tax_id", { taxId: company.tax_id }) : "", [company?.city, company?.address].filter(Boolean).join(", ")].filter(Boolean).join(" · ");
  const today = dmy(todayIso());

  const sheets = (f: PrintForm, c: PrintChoice, preview: boolean) => {
    const s = look(f, c);
    const add = partsOf(c);
    const photosOf = (p: PrintPart) => p.photos?.flatMap((x) => (urlOf(x.id) ? [{ src: urlOf(x.id) ?? "", caption: x.caption }] : []));
    const separate = card ? add.filter((p) => p.photos) : add;
    const main: SheetDoc = {
      title: f.heading,
      subtitle: f.subtitle,
      head: f.table.head,
      rows: f.table.rows,
      total: f.table.total,
      summary: f.table.summary,
      official: f.official,
      mark: f.mark,
      act: f.act,
      stamp: f.stamp,
      signatures: s.signatures,
      extra: card ? add.flatMap((p) => (p.table ? [{ title: p.title, head: p.table.head, rows: p.table.rows }] : [])) : undefined,
    };
    const rest = separate.map((p): SheetDoc => ({ title: `${p.title} · ${f.heading}`, subtitle: f.subtitle, head: p.table?.head ?? [], rows: p.table?.rows ?? [], total: p.table?.total, photos: photosOf(p) }));
    return <SheetPages docs={[main, ...rest]} settings={s} storeName={storeName} storeLogo={prefs.storeLogo()?.data} storeLine={storeLine} date={today} preview={preview} />;
  };

  // Книга: каждая часть — отдельным листом; фото — картинками в первом столбце.
  const book = (f: PrintForm, c: PrintChoice, jpegs?: Map<string, Uint8Array>): XlsxSheet[] => [
    tableSheet({
      name: f.name,
      title: `${f.heading} · ${f.subtitle}`,
      header: f.table.head,
      rows: f.table.cells ?? f.table.rows,
      total: f.table.total,
      counted: f.table.counted,
      notes: f.table.summary ? [f.table.summary] : undefined,
    }),
    ...partsOf(c).map((p): XlsxSheet => {
      const heading = `${p.title} · ${f.heading}`;
      if (p.table) return tableSheet({ name: p.title, title: heading, header: p.table.head, rows: p.table.cells ?? p.table.rows, total: p.table.total });
      const photos = p.photos ?? [];
      return {
        name: p.title,
        title: heading,
        header: [tr("print.photo"), tr("print.photo_caption")],
        rows: photos.map((x) => [null, x.caption]),
        images: photos.flatMap((x, row) => {
          const src = urlOf(x.id);
          const jpeg = jpegs ? jpegs.get(x.id) : new Uint8Array();
          return src && jpeg ? [{ row, jpeg, src }] : [];
        }),
      };
    }),
  ];

  const photosPending = (c: PrintChoice) => partsOf(c).some((p) => p.photos?.some((x) => !urlOf(x.id)));

  const record = (c: PrintChoice) => void api.output(session, { output: c.output, file: c.file, form: c.form, title: `${title}${subtitle ? ` · ${subtitle}` : ""}`, ...placeOf(window.location.hash) }).catch(() => undefined);

  const start = (c: PrintChoice) => {
    const f = formOf(c);
    if (f && !isTape(f) && !isPoster(f) && c.output !== "print" && c.file === "xlsx") {
      void (async () => {
        try {
          const jpegs = new Map<string, Uint8Array>();
          for (const p of partsOf(c)) for (const x of p.photos ?? []) {
            const src = urlOf(x.id);
            const bytes = src ? await toJpeg(src) : null;
            if (bytes) jpegs.set(x.id, bytes);
          }
          outputFile(c, `${safeFileName(f.fileName)}.xlsx`, buildXlsxBook(book(f, c, jpegs)), XLSX_MIME, onError);
          record(c);
        } catch (e) {
          onError(e instanceof Error ? e.message : String(e));
        }
        onClose();
      })();
      return;
    }
    setAsking(null);
    setJob(c);
  };

  // «Печатать сразу»: настройки и этикетки получены — на принтер; печатать не на чем или спросить нужно — окно.
  useEffect(() => {
    if (!silent || !settings || (goods && !docs)) return;
    if (printer && sizeFits && total > 0 && total <= CONFIRM_FROM) setJob({ output: "print", file: "pdf", form: LABELS, parts: [] });
    else setSilent(false);
  }, [silent, settings, goods, docs, printer, sizeFits, total]);

  // Лист уже на странице — вывод и закрытие. Этикетки отмечаются в документе, только когда система приняла задание.
  useEffect(() => {
    if (!job) return;
    const t = window.setTimeout(() => {
      const close = () => cb.current.onClose();
      const fail = (m: string) => cb.current.onError(m);
      const f = formOf(job);
      record(job);
      if (f) {
        const tape = prefs.receiptTape();
        const p = isTape(f) ? { widthMm: tape, heightMm: 200, marginsMm: [0, 0, 0, 0] as [number, number, number, number] } : isPoster(f) ? sheetPaper(f.size, "portrait", "normal") : sheetPaper("A4", look(f, job).orientation, look(f, job).margins);
        if (isTape(f) && job.output === "print") {
          printPage(undefined, p, prefs.receiptPrinter(), safeFileName(f.fileName))
            .then((r) => {
              if (r === "cancelled") return;
              sayPrinted(prefs.receiptPrinter());
              cb.current.onPrinted?.();
            })
            .catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)))
            .finally(close);
        } else outputSheet({ ...job, fileName: safeFileName(f.fileName) }, p, close, fail);
        return;
      }
      const p = sheet ? labelPaper(210, 297) : labelPaper(size.w, size.h);
      const src = cb.current.labels;
      const fileName = safeFileName(tr(src?.kind === "places" ? "print.place_labels_file" : "print.labels_file", { today }));
      if (job.output !== "print") {
        outputSheet({ ...job, fileName }, p, close, fail);
        return;
      }
      void (async () => {
        try {
          if ((await (badges ? printNoFile(p, printer) : printPage(undefined, p, printer, fileName))) === "printed") {
            sayPrinted(printer);
            if (src?.kind === "places") {
              await api.placeLabelsPrinted(session, src.places.map((x) => x.id));
              src.onPrinted?.();
            }
            for (const d of chosen) if (d.id && labelCount([d]) > 0) await api.labelsPrinted(session, d.id, labelCount([d]), printer);
            cb.current.onPrinted?.();
          }
        } catch (e) {
          fail(e instanceof Error ? e.message : tr("labels.mark_printed_failed"));
        }
        close();
      })();
    }, 50);
    return () => window.clearTimeout(t);
    // Задание запускается один раз: данные окна к этому времени уже не меняются.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job]);

  if (job) {
    const f = formOf(job);
    if (f && isTape(f)) {
      return (
        <PrintArea className="uk-print-area--receipt">
          <style>{`@page { size: ${prefs.receiptTape()}mm 200mm; margin: 0; }`}</style>
          {f.tape}
        </PrintArea>
      );
    }
    if (f && isPoster(f)) {
      return (
        <PrintArea className="uk-print-area--sheet">
          <style>{`@page { size: ${f.size} portrait; margin: ${PAGE_MARGIN.normal}; }`}</style>
          {f.poster}
        </PrintArea>
      );
    }
    if (f) {
      const s = look(f, job);
      return (
        <PrintArea className="uk-print-area--sheet">
          <PageRule css={`@page { size: A4 ${s.orientation}; margin: ${PAGE_MARGIN[s.margins] ?? PAGE_MARGIN.normal}; }`} />
          {sheets(f, job, false)}
        </PrintArea>
      );
    }
    return (
      <PrintArea className={sheet ? "uk-print-area--a4" : "uk-print-area--thermal"} vars={!sheet && job.output === "print" ? { "--label-shift": `${prefs.labelShift()}mm` } : undefined}>
        <style>{sheet ? "@page { size: A4; margin: 0; }" : `@page { size: ${size.w}mm ${size.h}mm; margin: 0; }`}</style>
        {sheet ? labelSheets(sheet) : labelNodes(false)}
      </PrintArea>
    );
  }

  if (silent) return null;

  const kindButton = (k: { key: string; title: string; desc: string; w: number; h: number }, on: boolean, pick: () => void) => {
    const fits = fitsPaper(k, paper);
    return (
      <ChoiceTile
        key={k.key}
        title={k.title}
        meta={tr("labels.w_h_mm", { w: k.w, h: k.h })}
        desc={k.desc}
        selected={on && fits}
        disabled={!fits}
        hint={fits ? undefined : tr("print.kind_no_paper", { paper: paperTitle(paper) })}
        onClick={pick}
      />
    );
  };

  return (
    <>
      <PrintExportDialog
        title={title}
        subtitle={subtitle}
        forms={options}
        parts={parts.map((p): PrintPartOption => ({ key: p.key, label: p.label, desc: p.desc, on: p.on, locked: p.locked }))}
        partsLabel={card ? tr("print.parts") : undefined}
        initialForm={initial ?? (doc && set.a4_forms[doc])}
        options={(c) =>
          c.form !== LABELS || !labels || labels.kind === "badges" ? null : (
            <>
              <div className="uk-sh__field">
                <span className="uk-sh__lbl">{tr("labels.kind")}</span>
                <div className="uk-sh__kinds" role="radiogroup" aria-label={tr("labels.kind")}>
                  {labels.kind === "places"
                    ? PLACE_KINDS.map((k) => kindButton(k, k.key === placeKind.key, () => setPlaceKind(k.key)))
                    : LABEL_KINDS.map((k) => kindButton(k, k.key === kind.key, () => setKind(k.key)))}
                </div>
                {labels.kind === "goods" && kind !== wanted && <p className="uk-set-hint">{tr("print.kind_swapped", { wanted: wanted.title, kind: kind.title, paper: paperTitle(paper) })}</p>}
              </div>
              {labels.kind === "goods" && chosen.length > 0 && (
                <div className="uk-sh__field">
                  <span className="uk-sh__lbl">{tr("print.label_qty")}</span>
                  <Segmented
                    label={tr("print.label_qty")}
                    value={Object.keys(own).length > 0 ? -1 : each ? 1 : 0}
                    options={[
                      [0, tr(labels.byDoc ? "print.qty_doc" : "print.qty_stock")],
                      [1, tr("print.qty_each")],
                    ]}
                    onChange={(v) => {
                      setEach(v === 1);
                      setOwn({});
                      setBadQty({});
                      setPreset((n) => n + 1);
                    }}
                    noDirty
                  />
                  <div key={preset} className="uk-sh__qty" role="group" aria-label={tr("print.qty_by_size")}>
                    {chosen.flatMap((d, n) =>
                      d.items.map((i, k) => {
                        const key = labelKey(n, k);
                        const name = [i.name, i.size_label].filter(Boolean).join(" · ");
                        return (
                          <div key={key} className="uk-sh__qty-row">
                            <span className="uk-sh__qty-name" title={name}>
                              {i.name}
                            </span>
                            {i.size_label && <b className="uk-num">{i.size_label}</b>}
                            <Stepper
                              label={name}
                              value={i.qty}
                              onChange={(v) => setOwn((o) => ({ ...o, [key]: v }))}
                              onInvalid={(bad) => setBadQty((b) => ({ ...b, [key]: bad }))}
                            />
                          </div>
                        );
                      }),
                    )}
                  </div>
                </div>
              )}
            </>
          )
        }
        hint={(c) => {
          if (c.form === LABELS) {
            if (badges) return null;
            if (phone) return tr("print.labels_total_phone", { total, forms: plural(total, FORMS), paper: paperTitle(paper) });
            return tr("print.labels_total_hint", { total, forms: plural(total, FORMS), paper: paperTitle(paper), printer: printer ?? tr("print.printer_not_set") });
          }
          const f = formOf(c);
          if (!f) return null;
          if (isPoster(f)) return tr("print.poster_hint", { size: f.size });
          if (phone && !(c.output !== "print" && c.file === "xlsx")) return tr("print.phone_hint");
          if (isTape(f)) return tr("print.tape_hint", { tape: prefs.receiptTape() });
          if (c.output !== "print" && c.file === "xlsx") return f.stamp ? tr("print.excel_list_hint") : tr("print.excel_doc_hint");
          return tr("print.pdf_hint", {
            orientation: look(f, c).orientation === "landscape" ? tr("print.landscape") : tr("print.portrait"),
            columns: f.table.head.length,
            forms: plural(f.table.head.length, COLUMNS),
          });
        }}
        warning={(c) => (c.form !== LABELS ? null : !sizeFits ? tr("print.kind_no_paper", { paper: paperTitle(paper) }) : badges ? tr("print.badges_warning", { total }) : null)}
        disabled={(c) => settings === null || (c.form === LABELS ? total === 0 || !sizeFits || Object.values(badQty).some(Boolean) : photosPending(c))}
        preview={(c) => {
          if (c.form === LABELS) {
            if (labels?.kind === "goods" && !docs) return <span className="uk-sh__hint">{tr("print.labels_loading")}</span>;
            if (sheet && sizeFits) {
              return (
                <Portions
                  key={size.key}
                  step={LABEL_SHEETS_STEP}
                  items={labelSheets(sheet).map((x, i) => (
                    <div key={i} className="uk-a4-view">
                      {x}
                    </div>
                  ))}
                />
              );
            }
            return (
              <div className="uk-lbls__zoom uk-sh__labels">
                <Portions key={size.key} step={LABELS_STEP} items={labelNodes(true)} />
              </div>
            );
          }
          const f = formOf(c);
          if (!f) return null;
          if (isTape(f)) return f.tape;
          if (isPoster(f)) return f.poster;
          return c.output !== "print" && c.file === "xlsx" ? <ExcelSheet sheets={book(f, c)} /> : sheets(f, c, true);
        }}
        onDone={(c) => (c.form === LABELS && (badges || total > CONFIRM_FROM) ? setAsking(c) : start(c))}
        onClose={onClose}
      />
      {asking && labels?.kind === "badges" && (
        <ActionConfirm group="badges"
          title={tr("print.badges_question")}
          text={tr("print.badges_question_text", { total })}
          okLabel={tr("common.do_print")}
          danger={false}
          onConfirm={async (confirmation) => {
            setIssued(await api.issueBadges(session, { user_ids: labels.people.map((p) => p.id), confirmation }));
            labels.onIssued?.();
            start(asking);
          }}
          onClose={() => setAsking(null)}
        />
      )}
      {asking && !badges && (
        <ConfirmDialog
          title={tr("labels.print_question", { total, total2: plural(total, FORMS) })}
          text={tr("labels.print_over_200")}
          okLabel={tr("common.do_print")}
          pin={false}
          danger={false}
          onConfirm={async () => start(asking)}
          onClose={() => setAsking(null)}
        />
      )}
    </>
  );
}

/** Снимок для книги Excel — JPEG до 320 px: WebP Excel не показывает. */
async function toJpeg(src: string): Promise<Uint8Array | null> {
  const bmp = await createImageBitmap(await (await fetch(src)).blob());
  const k = Math.min(1, 320 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * k);
  canvas.height = Math.round(bmp.height * k);
  canvas.getContext("2d")?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.85));
  return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
}
