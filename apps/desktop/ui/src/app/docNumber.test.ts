import { describe, expect, it } from "vitest";

import { noHas, noText, parseNo, typedNo } from "./docNumber";

describe("номера по компьютерам (ADR-0063)", () => {
  it("показ: прежние — как были, новые — с номером компьютера", () => {
    expect([noText(48), noText(2_000_048), noText(1_000_125), noText(null)]).toEqual(["48", "2\u201148", "1\u2011125", ""]);
  });
  it("набранный номер", () => {
    expect(["2-48", "2\u201148", "№ 2-48", "48"].map(parseNo)).toEqual([2_000_048, 2_000_048, 2_000_048, 48]);
    expect(["", "0", "2-", "2-0", "0-48", "D-101", "2-48-1", "9999-1"].map(parseNo)).toEqual(Array(8).fill(null));
  });
  it("набирают по одной цифре: «5», «5-», «5-1»; дефис — любой, что есть на клавиатуре (замечание 842)", () => {
    expect(["5", "5-", "5-1", "5–1", "5 1", "5.1", "5/1", "D-1"].map(typedNo)).toEqual([5, 5_000_000, 5_000_001, 5_000_001, 5_000_001, 5_000_001, 5_000_001, null]);
    expect([noHas(5_000_001, "5"), noHas(2_000_005, "5"), noHas(2_000_001, "5")]).toEqual([true, true, false]);
  });
  it("поиск в истории смены", () => {
    expect([noHas(2_000_048, "48"), noHas(2_000_048, "2-4"), noHas(1_000_048, "2-4"), noHas(48, "1")]).toEqual([true, true, false, false]);
  });
});
