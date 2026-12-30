import { beforeEach, expect, test, vi } from "vitest";
import { api, RequestError, type CheckInput, type CheckView } from "../../api/client";
import { prefs } from "../../app/prefs";
import { dropHeld, flushHeld, hasHeld, holdLater, keepDraft } from "./autoHold";

const input: CheckInput = {
  id: "c1",
  seller_id: null,
  lines: [{ sku_id: "s1", qty: 1, discount: 500, discount_bp: null }],
  payments: [],
  hold: true,
  discount_confirmation: null,
  no_stock_confirmation: null,
  fiscal_number: null,
  typed_by: null,
  typed_at: null,
  customer_id: null,
  birthday: false, order_id: null, resumed: false,
};
/** Тот же чек с именем и временем набравшего. */
const typed: CheckInput = { ...input, typed_by: "u1", typed_at: "2026-12-24T09:40:00.000Z" };
const create = vi.spyOn(api, "createCheck");
const ok = {} as CheckView;

/** Хранилище компьютера: переживает перезапуск программы. */
let disk: string | null = null;
vi.spyOn(prefs, "posDraft").mockImplementation(() => disk);
vi.spyOn(prefs, "savePosDraft").mockImplementation((v) => {
  disk = v;
});

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-24T09:40:00Z"), toFake: ["Date"] });
  dropHeld();
  create.mockReset();
});

/** Программу закрыли и открыли: память пуста, хранилище — прежнее. */
async function restart() {
  vi.resetModules();
  const fresh = await import("../../app/prefs");
  vi.spyOn(fresh.prefs, "posDraft").mockImplementation(() => disk);
  vi.spyOn(fresh.prefs, "savePosDraft").mockImplementation((v) => {
    disk = v;
  });
  const { api: next } = await import("../../api/client");
  const send = vi.spyOn(next, "createCheck").mockResolvedValue(ok);
  return { send, hold: await import("./autoHold") };
}

test("431: чек откладывает тот, кто набрал", async () => {
  create.mockResolvedValue(ok);
  holdLater("кассир", "u1", input);
  expect(await flushHeld("следующий")).toBeNull();
  expect(create.mock.calls).toEqual([["кассир", typed]]);
});

test("нет связи — чек ждёт следующего входа в кассу; сессия закончилась — отправляет вошедший", async () => {
  create.mockRejectedValueOnce(new RequestError(0, "offline", "нет связи"));
  create.mockRejectedValueOnce(new RequestError(0, "offline", "нет связи"));
  holdLater("кассир", "u1", input);
  expect(await flushHeld("следующий")).toBeNull();
  create.mockRejectedValueOnce(new RequestError(401, "unauthorized", "сессия"));
  create.mockResolvedValue(ok);
  expect(await flushHeld("следующий")).toBeNull();
  expect(create.mock.calls.at(-1)).toEqual(["следующий", typed]);
  const calls = create.mock.calls.length;
  await flushHeld("следующий");
  expect(create.mock.calls.length).toBe(calls);
});

test("скидка больше суммы строки — чек откладывается без скидки; отказ сервера виден в кассе", async () => {
  create.mockRejectedValueOnce(new RequestError(422, "validation", "Скидка"));
  create.mockResolvedValueOnce(ok);
  holdLater("кассир", "u1", input);
  expect(await flushHeld("следующий")).toBeNull();
  expect(create.mock.calls.at(-1)?.[1].lines[0].discount).toBe(0);
  create.mockRejectedValue(new RequestError(422, "validation", "Смена не открыта"));
  holdLater("кассир", "u1", input);
  expect(await flushHeld("следующий")).toBe("Смена не открыта");
  expect(await flushHeld("следующий")).toBeNull();
});

test("118: программу закрыли с набранным чеком — после запуска он откладывается один раз, с именем и временем набравшего", async () => {
  keepDraft("u1", input);
  const { send, hold } = await restart();
  expect(hold.hasHeld()).toBe(true);
  vi.setSystemTime(new Date("2026-12-25T03:00:00Z"));
  expect(await hold.flushHeld("следующий")).toBeNull();
  expect(send.mock.calls).toEqual([["следующий", typed]]);
  expect(hold.hasHeld()).toBe(false);
  expect(disk).toBeNull();
});

test("118: чек без связи переживает закрытие программы; сессия на диск не пишется", async () => {
  create.mockRejectedValue(new RequestError(0, "offline", "нет связи"));
  holdLater("секретная-сессия", "u1", input);
  await flushHeld("секретная-сессия");
  expect(disk).not.toContain("секретная-сессия");
  const { send, hold } = await restart();
  await hold.flushHeld("следующий");
  expect(send.mock.calls).toEqual([["следующий", typed]]);
});

test("118: оплаченный или очищенный чек после запуска не появляется", async () => {
  keepDraft("u1", input);
  keepDraft("u1", null);
  expect(disk).toBeNull();
  expect((await restart()).hold.hasHeld()).toBe(false);
});

test("118: вошедший без права продавать чек не теряет", async () => {
  create.mockRejectedValueOnce(new RequestError(403, "forbidden", "Нет права"));
  create.mockRejectedValueOnce(new RequestError(403, "forbidden", "Нет права"));
  holdLater("кассир", "u1", input);
  expect(await flushHeld("без права")).toBeNull();
  expect(hasHeld()).toBe(true);
});

test("1101: чек успели оплатить, ответ потерялся — откладывается только добавленное после оплаты, под одним номером", async () => {
  const [sold] = input.lines;
  create.mockRejectedValueOnce(new RequestError(409, "already_posted", "Чек № 5 уже проведён"));
  create.mockRejectedValueOnce(new RequestError(0, "offline", "нет связи"));
  create.mockRejectedValueOnce(new RequestError(409, "already_posted", "Чек № 5 уже проведён"));
  create.mockResolvedValueOnce(ok);
  const read = vi.spyOn(api, "posCheckNow").mockResolvedValue({ lines: [{ sku_id: sold.sku_id, qty: sold.qty }] } as never);
  holdLater("кассир", "u1", { ...input, lines: [...input.lines, { sku_id: "новый", qty: 1, discount: 0, discount_bp: null }] });
  await flushHeld("следующий");
  expect(await flushHeld("следующий")).toBeNull();
  expect(hasHeld()).toBe(false);
  const sent = create.mock.calls.map((c) => c[1]).filter((c) => c.id !== input.id);
  expect(sent.at(-1)?.lines).toEqual([{ sku_id: "новый", qty: 1, discount: 0, discount_bp: null }]);
  expect(sent.at(-1)?.hold).toBe(true);
  expect(sent.at(-2)?.id).toBe(sent.at(-1)?.id);
  read.mockRestore();
});
