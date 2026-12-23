import { saveBytes } from "./native";
import { tr } from "./i18n";
import { MONEY_TITLE, NUMERIC_TITLE } from "./i18n/data";
import { formatMoney } from "./format";
// Выгрузка таблицы в Excel (.xlsx, ТЗ 10.5) без сторонних библиотек: книга из одного или нескольких листов,
// ZIP без сжатия. Числа — числами (суммы — в тенге), остальное — строками.

export type Cell = string | number | null | { readonly tenge: number } | DateValue | PercentValue | SumValue;

const enc = new TextEncoder();

function crc32(data: Uint8Array): number {
  let c = ~0;
  for (let i = 0; i < data.length; i++) {
    c ^= data[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

/** ZIP-архив без сжатия (метод 0): файлы OOXML. */
export function zipStore(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, f.data.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(local.buffer), name, f.data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, f.data.length, true);
    cen.setUint32(24, f.data.length, true);
    cen.setUint16(28, name.length, true);
    cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), name);
    offset += 30 + name.length + f.data.length;
  }
  const centralSize = central.reduce((n, c) => n + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of all) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Буквы столбца Excel: 0 — A, 26 — AA. */
export function columnLetters(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

export interface XlsxSheet {
  name: string;
  header: string[];
  rows: Cell[][];
  /** Строка заголовка листа над названиями столбцов: «Приходы · Весь список». */
  title?: string;
  /** Снимки в первом столбце («Фото товаров»): строка данных, JPEG и адрес для предпросмотра. */
  images?: { row: number; jpeg: Uint8Array; src: string }[];
}

/**
 * Книга .xlsx: строка заголовка листа (если задана — как в просмотре «Поделиться»: «Приходы · Весь список»),
 * затем названия столбцов (жирным), дальше — данные.
 */
export function buildXlsx(sheet: string, header: string[], rows: Cell[][], title?: string): Uint8Array {
  return buildXlsxBook([{ name: sheet, header, rows: sheetRows(header, rows, Boolean(title)), title }]);
}

/**
 * Строки листа: суммы «7 500 ₸», числа, проценты и даты — числами со своим форматом, чтобы их можно было сложить и
 * отсортировать; строка «Итого» по столбцам сумм — формулами (замечание 20 к b1.3, решение 21.12.2026). Таблица, где
 * «Итого» уже есть, его не получает второй раз. Тем же видит лист и просмотр окна (замечание 13 к b1.4).
 */
export function sheetRows(header: string[], rows: Cell[][], titled = true): Cell[][] {
  const data = typedRows(header, rows);
  const hasTotal = data.some((r) => typeof r[0] === "string" && r[0].startsWith(tr("kit.total")));
  const moneyCols = header.map((h, i) => MONEY_TITLE.test(h) && data.some((r) => r[i] instanceof MoneyValue));
  if (moneyCols.some(Boolean) && !hasTotal && data.length > 0) {
    data.push(header.map((_, i) => (i === 0 ? tr("kit.total") : moneyCols[i] ? sumOf(data, i, null, titled) : null)));
  }
  return data;
}

function typedRows(header: string[], rows: Cell[][]): Cell[][] {
  return rows.map((row) => row.map((v, i) => (typeof v === "string" ? typed(v, header[i] ?? "") : v)));
}

/**
 * Лист таблицы с итогами-формулами: `total` — строка «Итого» с экрана (в каких столбцах итог есть), `counted` — какие
 * строки в него входят (черновики в «Итого» списка не входят), `notes` — строки под таблицей.
 */
export function tableSheet(t: { name: string; title?: string; header: string[]; rows: Cell[][]; total?: string[]; counted?: boolean[]; notes?: string[] }): XlsxSheet {
  if (!t.total) return { name: t.name, title: t.title, header: t.header, rows: [...sheetRows(t.header, t.rows, Boolean(t.title)), ...(t.notes ?? []).map((n) => [n])] };
  const data = typedRows(t.header, t.rows);
  const total = t.total.map((v, i): Cell => {
    if (!v) return null;
    const numeric = i > 0 && data.some((r) => isNumberCell(r[i] ?? null) && !(r[i] instanceof DateValue) && !(r[i] instanceof PercentValue));
    return numeric ? sumOf(data, i, t.counted ?? null, Boolean(t.title)) : typed(v, t.header[i] ?? "");
  });
  return { name: t.name, title: t.title, header: t.header, rows: [...data, ...(data.length ? [total] : []), ...(t.notes ?? []).map((n) => [n])] };
}

/** Сумма столбца формулой `SUM` — по строкам, которые входят в итог. */
function sumOf(data: Cell[][], column: number, counted: boolean[] | null, titled: boolean): SumValue {
  const first = titled ? 3 : 2;
  const letter = columnLetters(column);
  const ranges: string[] = [];
  let money = false;
  let sum = 0;
  for (let i = 0; i < data.length; ) {
    if (counted && !counted[i]) {
      i++;
      continue;
    }
    const from = i;
    while (i < data.length && (!counted || counted[i])) {
      const v = data[i][column];
      if (typeof v === "number") sum += v;
      else if (v !== null && typeof v === "object" && "tenge" in v) {
        sum += v.tenge;
        money = true;
      }
      i++;
    }
    ranges.push(i - from === 1 ? `${letter}${first + from}` : `${letter}${first + from}:${letter}${first + i - 1}`);
  }
  // У SUM не больше 255 частей: длинный прерывистый список — суммой нескольких SUM.
  const parts: string[] = [];
  for (let i = 0; i < ranges.length; i += 200) parts.push(`SUM(${ranges.slice(i, i + 200).join(",")})`);
  return new SumValue(parts.join("+") || "0", Math.round(sum * 100) / 100, money);
}

/** Сумма в книге: число тенге со своим форматом «# ##0,00 ₸». */
export class MoneyValue {
  constructor(readonly tenge: number) {}
}

/** Дата (и время) в книге: число дней Excel со своим форматом. */
export class DateValue {
  constructor(
    readonly serial: number,
    readonly text: string,
  ) {}
}

/** Процент в книге: «25 %» — число 25. */
export class PercentValue {
  constructor(
    readonly percent: number,
    readonly text: string,
  ) {}
}

/** Итог формулой: Excel пересчитает его сам, `value` видно до пересчёта. */
export class SumValue {
  constructor(
    readonly formula: string,
    readonly value: number,
    readonly money: boolean,
  ) {}
}

export function isNumberCell(v: Cell): boolean {
  return typeof v === "number" || (v !== null && typeof v === "object");
}

/** Как значение видно в ячейке — для предпросмотра. */
export function cellText(v: Cell): string {
  if (v === null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number") return numberText(v);
  if (v instanceof DateValue || v instanceof PercentValue) return v.text;
  if (v instanceof SumValue) return v.money ? formatMoney(Math.round(v.value * 100)) : numberText(v.value);
  return formatMoney(Math.round(v.tenge * 100));
}

const numberText = (n: number) => String(n).replace(".", ",").replace("-", "−");

const amount = (sign: string, whole: string, rest: string | undefined) => {
  const n = Number(whole.replace(/[\u00a0\u202f ]/g, "")) + (rest ? Number(`0.${rest}`) : 0);
  return sign === "−" || sign === "-" ? -n : n;
};

/** Текст с экрана → значение ячейки: сумма, процент, дата; число — только в числовом столбце (артикул — текст). */
function typed(v: string, header: string): Cell {
  const s = v.trim();
  const m = /^([−+-]?)([\d\u00a0\u202f ]+)(?:,(\d+))?[\u00a0 ]?(₸|%)?$/.exec(s);
  if (m && /\d/.test(m[2])) {
    const n = amount(m[1], m[2], m[3]);
    if (m[4] === "₸") return new MoneyValue(n);
    if (m[4] === "%") return new PercentValue(n, s);
    if (NUMERIC_TITLE.test(header)) return n;
  }
  const d = /^(\d{2})\.(\d{2})\.(\d{4})(?:, (\d{2}):(\d{2}))?$/.exec(s);
  if (d) {
    const days = Date.UTC(Number(d[3]), Number(d[2]) - 1, Number(d[1])) / 86_400_000 + 25_569;
    return new DateValue(d[4] ? days + (Number(d[4]) * 60 + Number(d[5])) / 1440 : days, s);
  }
  return s === "—" && NUMERIC_TITLE.test(header) ? null : v;
}

/** Имена листов книги: без знаков, запрещённых в Excel, не длиннее 31 и разные. */
export function sheetNames(names: string[]): string[] {
  const seen = new Set<string>();
  return names.map((n) => {
    const base = n.replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 31) || "1";
    let name = base;
    for (let i = 2; seen.has(name.toLowerCase()); i++) name = `${base.slice(0, 31 - String(i).length - 1)} ${i}`;
    seen.add(name.toLowerCase());
    return name;
  });
}

/** Книга из нескольких листов: шаблон прихода — «Приход» и «Подсказки» (ADR-0028). */
export function buildXlsxBook(sheets: XlsxSheet[]): Uint8Array {
  const cell = (v: Cell, r: number, c: number, style = 0) => {
    const ref = `${columnLetters(c)}${r + 1}`;
    if (v === null || v === "") return "";
    if (typeof v === "number") return `<c r="${ref}"${style ? ` s="${style}"` : ""}><v>${v}</v></c>`;
    if (v instanceof DateValue) return `<c r="${ref}" s="${Number.isInteger(v.serial) ? 3 : 4}"><v>${v.serial}</v></c>`;
    if (v instanceof PercentValue) return `<c r="${ref}" s="5"><v>${v.percent}</v></c>`;
    if (v instanceof SumValue) return `<c r="${ref}" s="${v.money ? 6 : 1}"><f>${xml(v.formula)}</f><v>${v.value}</v></c>`;
    if (typeof v === "object") return `<c r="${ref}" s="2"><v>${v.tenge}</v></c>`;
    return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ""}><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
  };
  const sheetXml = (sh: XlsxSheet) => {
    const all: Cell[][] = sh.title ? [[sh.title], sh.header, ...sh.rows] : [sh.header, ...sh.rows];
    const headRow = sh.title ? 1 : 0;
    const tall = new Set(sh.images?.map((m) => m.row + headRow + 1));
    const data = all.map((row, r) => `<row r="${r + 1}"${tall.has(r) ? ' ht="66" customHeight="1"' : ""}>${row.map((v, c) => cell(v, r, c, r <= headRow ? 1 : 0)).join("")}</row>`).join("");
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetViews><sheetView workbookViewId="0"><pane ySplit="${headRow + 1}" topLeftCell="A${headRow + 2}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${sh.header.map((_, c) => `<col min="${c + 1}" max="${c + 1}" width="${columnWidth(sh, c)}" customWidth="1"/>`).join("")}</cols><sheetData>${data}</sheetData>${sh.images?.length ? '<drawing r:id="rId1"/>' : ""}</worksheet>`;
  };
  const n = sheets.map((_, i) => i + 1);
  const names = sheetNames(sheets.map((sh) => sh.name));
  const drawn = n.filter((i) => sheets[i - 1].images?.length);
  const files: Record<string, string> = {
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${drawn.length ? '<Default Extension="jpeg" ContentType="image/jpeg"/>' : ""}${drawn.map((i) => `<Override PartName="/xl/drawings/drawing${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`).join("")}<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${n.map((i) => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    "_rels/.rels":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${names.map((name, i) => `<sheet name="${xml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${n.map((i) => `<Relationship Id="rId${i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="4"><numFmt numFmtId="164" formatCode="#,##0.00\\ &quot;₸&quot;"/><numFmt numFmtId="165" formatCode="dd\\.mm\\.yyyy"/><numFmt numFmtId="166" formatCode="dd\\.mm\\.yyyy\\ hh:mm"/><numFmt numFmtId="167" formatCode="General\\ &quot;%&quot;"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="7"><xf/><xf fontId="1" applyFont="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="165" applyNumberFormat="1"/><xf numFmtId="166" applyNumberFormat="1"/><xf numFmtId="167" applyNumberFormat="1"/><xf numFmtId="164" fontId="1" applyFont="1" applyNumberFormat="1"/></cellXfs></styleSheet>',
  };
  sheets.forEach((sh, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(sh);
  });
  const media: { name: string; data: Uint8Array }[] = [];
  for (const i of drawn) {
    const sh = sheets[i - 1];
    const images = sh.images ?? [];
    const top = sh.title ? 2 : 1;
    const DRAW = "http://schemas.openxmlformats.org/drawingml/2006";
    const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    files[`xl/worksheets/_rels/sheet${i}.xml.rels`] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/drawing" Target="../drawings/drawing${i}.xml"/></Relationships>`;
    files[`xl/drawings/_rels/drawing${i}.xml.rels`] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${images.map((_, k) => `<Relationship Id="rId${k + 1}" Type="${REL}/image" Target="../media/image${i}_${k + 1}.jpeg"/>`).join("")}</Relationships>`;
    // Снимок 80 × 80 точек (762 000 EMU) в первом столбце своей строки.
    files[`xl/drawings/drawing${i}.xml`] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="${DRAW}/spreadsheetDrawing" xmlns:a="${DRAW}/main" xmlns:r="${REL}">${images.map((m, k) => `<xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>19050</xdr:colOff><xdr:row>${m.row + top}</xdr:row><xdr:rowOff>19050</xdr:rowOff></xdr:from><xdr:ext cx="762000" cy="762000"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${k + 1}" name="${k + 1}"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId${k + 1}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="762000" cy="762000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`).join("")}</xdr:wsDr>`;
    images.forEach((m, k) => media.push({ name: `xl/media/image${i}_${k + 1}.jpeg`, data: m.jpeg }));
  }
  return zipStore([...Object.entries(files).map(([name, text]) => ({ name, data: enc.encode(text) })), ...media]);
}

/** Ширина столбца — по самому длинному значению, от 8 до 50 знаков. */
function columnWidth(sh: XlsxSheet, c: number): number {
  if (c === 0 && sh.images?.length) return 12;
  const longest = Math.max((sh.header[c] ?? "").length, ...sh.rows.filter((r) => r.length > 1).map((r) => cellText(r[c] ?? null).length));
  return Math.min(50, Math.max(8, longest + 2));
}

/** Сохранить файл: в программе — окно «Сохранить как» системы, в браузере — загрузка (native.ts). */
export function downloadFile(name: string, bytes: Uint8Array, mime: string) {
  saveBytes(name, bytes, mime);
}

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
