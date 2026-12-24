import { describe, expect, it } from "vitest";
import { qrModules } from "@retail/ui-kit";
import { hitRow, pagesOf } from "../../app/searchModel";
import { birthdayText, customerEvent, customerName, rulesLink, rulesVersion, signupLink, sizesText } from "./customerModel";

describe("покупатели (ADR-0066)", () => {
  it("имя, день рождения и размеры — как в макете", () => {
    expect(customerName({ first_name: "Айжан", last_name: "Серикова" })).toBe("Серикова Айжан");
    expect(customerName({ first_name: "Айжан", last_name: null })).toBe("Айжан");
    expect(birthdayText("1990-11-20")).toBe("20 ноября");
    expect(birthdayText("01-05")).toBe("5 января");
    const scales = [
      { id: "a", name: "Обувь", values: ["37"] },
      { id: "b", name: "Одежда", values: ["44"] },
    ];
    expect(sizesText({ b: "44", a: "37" }, scales)).toBe("Обувь: 37 · Одежда: 44");
  });

  it("версия правил — датой, вторая за день — с номером", () => {
    expect(rulesVersion("2026-12-24")).toBe("24.12.2026");
    expect(rulesVersion("2026-12-24.2")).toBe("24.12.2026 (2)");
  });

  it("ссылки ведут на сервер учёта, а не на компьютер магазина", () => {
    const invite = { path: "/reg/abc", open: true, message: "" };
    expect(signupLink(invite, "qr")).toMatch(/^https?:\/\/[^/]+\/reg\/abc\?s=qr$/);
    expect(rulesLink(invite, "id-1")).toMatch(/\/reg\/abc\?c=id-1$/);
  });

  it("история называет поля, без значений; регистрация — сам покупатель", () => {
    expect(customerEvent({ at: "", event: "register", author: null, confirmed_by: "none", fields: [] })).toEqual({ action: "Регистрация", author: "покупатель", confirmed: "—", note: "—" });
    expect(customerEvent({ at: "", event: "update", author: "Дарья С.", confirmed_by: "pin", fields: ["phone", "birth_date"] })).toEqual({
      action: "Изменены данные",
      author: "Дарья С.",
      confirmed: "PIN-код",
      note: "Телефон, Дата рождения",
    });
  });

  it("общий поиск: находка ведёт в карточку, раздел — только с правом", () => {
    const hit = { kind: "customer", id: "c1", name: "Серикова Айжан", notes: ["+77012345678"], number: null, at: null, amount: null, qty: null, sizes: [], places: [], sku_id: null, status: null };
    expect(hitRow(hit)).toMatchObject({ title: "Серикова Айжан", sub: "+7 701 234 56 78", href: "#/sales/customers/c1" });
    const menu = [{ section: "sales", title: "Продажи" }] as Parameters<typeof pagesOf>[0]["menu"];
    const has = (permissions: string[]) => pagesOf({ menu, permissions }).some((p) => p.href === "#/sales/customers");
    expect(has(["sales.customers.view"])).toBe(true);
    expect(has(["sales.receipts.view"])).toBe(false);
  });

  it("QR-код: три поисковых узора 7×7 по углам", () => {
    const m = qrModules("https://example.test/reg/abc?s=qr");
    const n = m.length;
    for (const [r, c] of [
      [0, 0],
      [0, n - 7],
      [n - 7, 0],
    ]) {
      expect(m[r].slice(c, c + 7).every(Boolean)).toBe(true);
      expect(m[r + 1].slice(c, c + 7)).toEqual([true, false, false, false, false, false, true]);
    }
  });
});
