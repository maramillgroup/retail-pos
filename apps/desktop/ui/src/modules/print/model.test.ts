import type { LabelItem } from "../../api/client";
import { docParts, labelCount, labelRows, safeFileName, type LabelDoc } from "./model";

const item = (sku_id: string, qty: number) => ({ sku_id, qty }) as LabelItem;
const docs: LabelDoc[] = [
  { id: "a", items: [item("1", 2), item("2", 1)] },
  { id: "b", items: [item("3", 3)] },
];

describe("окно «Печать и экспорт» (ADR-0049)", () => {
  it("этикеток — по количеству или по одной на размер", () => {
    expect(labelCount(docs, false)).toBe(6);
    expect(labelCount(docs, true)).toBe(3);
    expect(labelRows(docs, false).map((i) => i.sku_id)).toEqual(["1", "1", "2", "3", "3", "3"]);
    expect(labelRows(docs, true).map((i) => i.sku_id)).toEqual(["1", "2", "3"]);
    expect(labelRows(docs, false, 4)).toHaveLength(4);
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
});
