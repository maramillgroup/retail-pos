import { describe, expect, it } from "vitest";
import { maskLog, pathOf } from "./journal";

describe("журнал без ПДн (замечание 74 к b1.2)", () => {
  it("скрывает телефоны, e-mail и токены, оставляет время и номера документов", () => {
    const m = maskLog("17.12.2026 14:05:09 api POST /stock/receipts — 409 приёмка № 12; +7 (701) 123-45-67 owner@demo.test eyJhbGciOiJIUzI1NiIsInR5cCI6");
    expect(m).toContain("17.12.2026 14:05:09");
    expect(m).toContain("приёмка № 12");
    expect(m).not.toContain("701");
    expect(m).not.toContain("owner@demo.test");
    expect(m).not.toContain("eyJhbGci");
  });
  it("адрес запроса — без идентификаторов", () => {
    expect(pathOf("/stock/receipts/01a283f5-84f2-742f-8ba4-b829f883d7b9/post?x=1")).toBe("/stock/receipts/:id/post");
  });
});
