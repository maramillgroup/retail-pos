import { buildXlsxBook, type Cell } from "../../../ui-kit/src/xlsx";

/**
 * Файл прихода из Excel на 500 строк (ADR-0028) — выдуманные тестовые данные, не данные магазина (репозиторий открыт).
 * Ошибки и особые случаи, как в макете ImportExcel и в ответах заказчика:
 * - строка 14 — нет цены продажи («Сапоги зимние кожа/мех»), строка 87 — размер «4» («Мокасины кожа, коричн.»),
 *   строка 203 — дубль строки 201 («Ботильоны замша, чёрные»);
 * - каждая 50-я со сдвигом: нет названия, неизвестная категория, размер не из сетки, нечитаемая закупка;
 * - оба способа записи пар («37, 37» и «37×2»), половинные размеры («36,5», «38.5»), пустая закупочная цена;
 * - заголовок «Розница» вместо «Цена продажи» — программа его не узнает, нужно окно сопоставления.
 */
export const IMPORT_HEADERS = ["Артикул", "Название", "Категория", "Тип", "Пол", "Сезон", "Цвет", "Бренд", "Размеры", "Закупочная цена", "Розница", "Штрихкод"];

const TYPES = ["Ботильоны", "Туфли", "Кроссовки", "Мокасины", "Сапоги", "Лоферы"];

export function importRows(): Cell[][] {
  const rows: Cell[][] = [];
  for (let i = 0; i < 500; i++) {
    const line = i + 2;
    const type = TYPES[i % TYPES.length];
    let article = `X-${String(i).padStart(4, "0")}`;
    let name = `${type} тестовые ${i}`;
    let category = "Обувь";
    let sizes = i % 3 === 0 ? "36, 36,5, 37×2" : i % 3 === 1 ? "37; 37; 38.5" : "38, 39×2, 40";
    let cost: Cell = 10000 + (i % 7) * 1500;
    let price: Cell = 20000 + (i % 7) * 3000;
    if (line === 14) {
      name = "Сапоги зимние кожа/мех";
      sizes = "38";
      cost = 20000;
      price = "";
    } else if (line === 87) {
      name = "Мокасины кожа, коричн.";
      sizes = "4";
      cost = 11000;
      price = 18500;
    } else if (line === 201) {
      article = "X-DUP";
      name = "Ботильоны замша, чёрные";
      sizes = "36, 38";
      cost = 13000;
      price = 22000;
    } else if (line === 203) {
      article = "X-DUP";
      name = "Ботильоны замша, чёрные";
      sizes = "37";
      cost = 13000;
      price = 22000;
    } else if (i % 50 === 17) name = "";
    else if (i % 50 === 23) category = "Шляпы";
    else if (i % 50 === 31) sizes = "36, 55";
    else if (i % 50 === 37) cost = "дорого";
    else if (i % 10 === 4) cost = "";
    rows.push([article, name, category, type, "Женское", "Осень-весна", "чёрный", "", sizes, cost, price, ""]);
  }
  return rows;
}

export function importXlsx(): Buffer {
  return Buffer.from(buildXlsxBook([{ name: "Приход", header: IMPORT_HEADERS, rows: importRows() }]));
}
