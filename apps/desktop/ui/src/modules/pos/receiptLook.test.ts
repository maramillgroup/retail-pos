import { describe, expect, it } from "vitest";
import type { CompanyView } from "../../api/client";
import { receiptHead } from "./receiptLook";

const company = {
  name: "Обувь у дома",
  legal_name: "ИП «Демо»",
  tax_id: "260040000011",
  city: "Астана",
  address: "ул. Проверочная, 18",
  work_hours: { from: "10:00", to: "20:00", days_off: ["mon", "sun"] },
  phone: "+77010000000",
  whatsapp: null,
  instagram: "my_shop",
} as unknown as CompanyView;

describe("шапка чека (замечание 559)", () => {
  it("организация, адрес, часы работы и контакты", () => {
    expect(receiptHead(company).map((t) => t.replace(/\u00a0/g, " "))).toEqual([
      "ИП «Демо», ИИН/БИН 260040000011",
      "Астана, ул. Проверочная, 18",
      "10:00–20:00, выходные: пн, вс",
      "Тел. +7 701 000 00 00",
      "Instagram my_shop",
    ]);
  });
  it("незаполненное не печатается", () => {
    expect(receiptHead({ ...company, address: " ", work_hours: null, phone: null, instagram: null, legal_name: "" })).toEqual(["ИИН/БИН 260040000011"]);
  });
});
