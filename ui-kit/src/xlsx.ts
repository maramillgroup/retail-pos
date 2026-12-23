import { saveBytes } from "./native";
import { tr } from "./i18n";
import { MONEY_TITLE } from "./i18n/data";
// Выгрузка таблицы в Excel (.xlsx, ТЗ 10.5) без сторонних библиотек: книга из одного или нескольких листов,
// ZIP без сжатия. Числа — числами (суммы — в тенге), остальное — строками.

export type Cell = string | number | null | { readonly tenge: number };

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

function col(i: number): string {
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
}

/**
 * Книга .xlsx: строка заголовка листа (если задана — как в просмотре «Поделиться»: «Приходы · Весь список»),
 * затем названия столбцов (жирным), дальше — данные.
 */
export function buildXlsx(sheet: string, header: string[], rows: Cell[][], title?: string): Uint8Array {
  return buildXlsxBook([{ name: sheet, header, rows: sheetRows(header, rows), title }]);
}

/**
 * Строки листа: суммы «7 500 ₸» — числами с форматом денег, чтобы их можно было сложить; строка «Итого» по столбцам
 * сумм (замечание 20 к b1.3). Таблица, где «Итого» уже есть, его не получает второй раз. Тем же видит лист и
 * просмотр «Поделиться» (замечание 13 к b1.4).
 */
export function sheetRows(header: string[], rows: Cell[][]): Cell[][] {
  const data: Cell[][] = rows.map((row) => row.map((v) => (typeof v === "string" ? (moneyCell(v) ?? v) : v)));
  const moneyCols = header.map((h, i) => MONEY_TITLE.test(h) && data.some((r) => r[i] instanceof MoneyValue));
  const hasTotal = data.some((r) => typeof r[0] === "string" && r[0].startsWith(tr("kit.total")));
  if (moneyCols.some(Boolean) && !hasTotal && data.length > 0) {
    data.push(header.map((_, i) => (i === 0 ? tr("kit.total") : moneyCols[i] ? new MoneyValue(data.reduce((a, r) => a + (r[i] instanceof MoneyValue ? (r[i] as MoneyValue).tenge : 0), 0)) : null)));
  }
  return data;
}

/** Сумма в книге: число тенге со своим форматом «# ##0,00 ₸». */
export class MoneyValue {
  constructor(readonly tenge: number) {}
}

/** «7 500,50 ₸» / «−12 000 ₸» → число тенге; не сумма — `null`. */
function moneyCell(v: string): MoneyValue | null {
  const m = /^([−+-]?)([\d\u00a0 ]+)(?:,(\d{1,2}))?\u00a0?₸$/.exec(v.trim());
  if (!m) return null;
  const n = Number(m[2].replace(/[\u00a0 ]/g, "")) + (m[3] ? Number(m[3].padEnd(2, "0")) / 100 : 0);
  return new MoneyValue(m[1] === "−" || m[1] === "-" ? -n : n);
}

/** Книга из нескольких листов: шаблон прихода — «Приход» и «Подсказки» (ADR-0028). */
export function buildXlsxBook(sheets: XlsxSheet[]): Uint8Array {
  const cell = (v: Cell, r: number, c: number, style = 0) => {
    const ref = `${col(c)}${r + 1}`;
    if (v === null || v === "") return "";
    if (typeof v === "number") return `<c r="${ref}"${style ? ` s="${style}"` : ""}><v>${v}</v></c>`;
    if (typeof v === "object") return `<c r="${ref}" s="2"><v>${v.tenge}</v></c>`;
    return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ""}><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
  };
  const sheetXml = (sh: XlsxSheet) => {
    const all: Cell[][] = sh.title ? [[sh.title], sh.header, ...sh.rows] : [sh.header, ...sh.rows];
    const headRow = sh.title ? 1 : 0;
    const data = all.map((row, r) => `<row r="${r + 1}">${row.map((v, c) => cell(v, r, c, r <= headRow ? 1 : 0)).join("")}</row>`).join("");
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${data}</sheetData></worksheet>`;
  };
  const n = sheets.map((_, i) => i + 1);
  const files: Record<string, string> = {
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${n.map((i) => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    "_rels/.rels":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((sh, i) => `<sheet name="${xml(sh.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${n.map((i) => `<Relationship Id="rId${i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00\\ &quot;₸&quot;"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf/><xf fontId="1" applyFont="1"/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs></styleSheet>',
  };
  sheets.forEach((sh, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(sh);
  });
  return zipStore(Object.entries(files).map(([name, text]) => ({ name, data: enc.encode(text) })));
}

/** Сохранить файл: в программе — окно «Сохранить как» системы, в браузере — загрузка (native.ts). */
export function downloadFile(name: string, bytes: Uint8Array, mime: string) {
  saveBytes(name, bytes, mime);
}

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
