import type { LabelItem } from "../../api/client";
import { docParts, labelCount, labelQty, labelRows, safeFileName, sentText, type LabelDoc } from "./model";

const item = (sku_id: string, qty: number) => ({ sku_id, qty }) as LabelItem;
const docs: LabelDoc[] = [
  { id: "a", items: [item("1", 2), item("2", 1)] },
  { id: "b", items: [item("3", 3)] },
];

describe("окно «Печать и экспорт» (ADR-0049)", () => {
  it("этикеток — по количеству или по одной на размер", () => {
    const each = labelQty(docs, true, {});
    expect(labelCount(labelQty(docs, false, {}))).toBe(6);
    expect(labelCount(each)).toBe(3);
    expect(labelRows(docs).map((i) => i.sku_id)).toEqual(["1", "1", "2", "3", "3", "3"]);
    expect(labelRows(each).map((i) => i.sku_id)).toEqual(["1", "2", "3"]);
    expect(labelRows(docs, 4)).toHaveLength(4);
  });

  it("количество меняют у каждого размера, вплоть до одной этикетки и нуля (472)", () => {
    expect(labelRows(labelQty(docs, false, { "0:0": 1, "0:1": 0, "1:0": 0 })).map((i) => i.sku_id)).toEqual(["1"]);
    expect(labelRows(labelQty(docs, true, { "1:0": 2 })).map((i) => i.sku_id)).toEqual(["1", "2", "3", "3"]);
  });

  it("имя файла — без «№», кавычек и знаков, запрещённых в Windows", () => {
    expect(safeFileName("Приёмка № 13 30.11.2026")).toBe("Приёмка_13_30.11.2026");
    expect(safeFileName("ТОО «Обувь: юг/запад»?")).toBe("ТОО_Обувь_югзапад");
  });

  it("дополнения: история — всегда, фото — только если есть, по одному на товар", () => {
    const line = (product_id: string, photo: string | null) => ({ product_id, name: "Ботильоны", article: "B-1", photo });
    expect(docParts(["Когда"], [["сегодня"]], [line("1", null)]).map((p) => p.key)).toEqual(["hist"]);
    const parts = docParts(["Когда"], [], [line("1", "p1"), line("1", "p1"), line("2", null)]);
    expect(parts.map((p) => p.key)).toEqual(["hist", "photos"]);
    expect(parts[1].photos).toHaveLength(1);
  });

  it("сообщение о печати — только сразу на принтер, без системного окна (1018)", () => {
    expect(sentText("Xprinter XP-365B")).toBe("Отправлено на печать: Xprinter XP-365B");
    expect(sentText(null)).toBeNull();
  });
});
