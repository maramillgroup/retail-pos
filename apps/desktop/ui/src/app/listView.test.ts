import { mergeView } from "./listView";

describe("Столбцы списка сотрудника", () => {
  it("вида нет — состав по умолчанию", () => {
    expect(mergeView(null, ["a", "b", "c"], ["c"])).toEqual({ order: ["a", "b", "c"], hidden: ["c"], perPage: 50 });
  });

  it("новые столбцы — в конец и выключены, убранные пропадают, остальное как было", () => {
    expect(mergeView({ order: ["b", "old", "a"], hidden: ["old", "a"], perPage: 25 }, ["a", "b", "c", "d"], ["d"])).toEqual({ order: ["b", "a", "c", "d"], hidden: ["a", "c", "d"], perPage: 25 });
  });
});
