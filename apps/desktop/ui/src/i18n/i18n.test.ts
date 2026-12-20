import { describe, expect, it } from "vitest";
import { kk } from "./kk";
import { ru } from "./ru";

describe("строки ru и kk (ADR-0039 п. 4)", () => {
  it("все ключи есть в обоих языках, пустых нет", () => {
    expect(Object.keys(kk).sort()).toEqual(Object.keys(ru).sort());
    for (const v of [...Object.values(ru), ...Object.values(kk)]) expect(v.trim()).not.toBe("");
  });
  it("касса — «Касса», не «РМК» (решение владельца 20.12.2026)", () => {
    for (const v of [...Object.values(ru), ...Object.values(kk)]) expect(v).not.toMatch(/РМК/);
    expect(ru["pos.menu"]).toBe("КАССА");
  });
});
