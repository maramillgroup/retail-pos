import { beforeEach, expect, test, vi } from "vitest";
import { api, RequestError, type CheckInput, type CheckView } from "../../api/client";
import { flushHeld, holdLater } from "./autoHold";

const input: CheckInput = {
  id: "c1",
  seller_id: null,
  lines: [{ sku_id: "s1", qty: 1, discount: 500, discount_bp: null }],
  payments: [],
  hold: true,
  discount_confirmation: null,
  no_stock_confirmation: null,
  fiscal_number: null,
};
const create = vi.spyOn(api, "createCheck");
const ok = {} as CheckView;

beforeEach(() => {
  create.mockReset();
});

test("431: чек откладывает тот, кто набрал", async () => {
  create.mockResolvedValue(ok);
  holdLater("кассир", input);
  expect(await flushHeld("следующий")).toBeNull();
  expect(create.mock.calls).toEqual([["кассир", input]]);
});

test("нет связи — чек ждёт следующего входа в кассу; сессия закончилась — отправляет вошедший", async () => {
  create.mockRejectedValueOnce(new RequestError(0, "offline", "нет связи"));
  create.mockRejectedValueOnce(new RequestError(0, "offline", "нет связи"));
  holdLater("кассир", input);
  expect(await flushHeld("следующий")).toBeNull();
  create.mockRejectedValueOnce(new RequestError(401, "unauthorized", "сессия"));
  create.mockResolvedValue(ok);
  expect(await flushHeld("следующий")).toBeNull();
  expect(create.mock.calls.at(-1)).toEqual(["следующий", input]);
  const calls = create.mock.calls.length;
  await flushHeld("следующий");
  expect(create.mock.calls.length).toBe(calls);
});

test("скидка больше суммы строки — чек откладывается без скидки; отказ сервера виден в кассе", async () => {
  create.mockRejectedValueOnce(new RequestError(422, "validation", "Скидка"));
  create.mockResolvedValueOnce(ok);
  holdLater("кассир", input);
  expect(await flushHeld("следующий")).toBeNull();
  expect(create.mock.calls.at(-1)?.[1].lines[0].discount).toBe(0);
  create.mockRejectedValue(new RequestError(422, "validation", "Смена не открыта"));
  holdLater("кассир", input);
  expect(await flushHeld("следующий")).toBe("Смена не открыта");
  expect(await flushHeld("следующий")).toBeNull();
});
