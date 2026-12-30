import { afterEach, expect, test, vi } from "vitest";
import { askingUnsent, setUnsentAsker } from "./unsent";

class Question extends Error {}
const question = (e: unknown) => (e instanceof Question ? e.message : null);
/** Сервер спрашивает, пока не сказано «продолжить без последних правок». */
const server = () => vi.fn(async (q: string) => (q ? "проведён" : Promise.reject(new Question("«Склад» не на связи"))));

afterEach(() => setUnsentAsker(null));

test("«Продолжить» повторяет действие, второй раз о том же документе не спрашивают", async () => {
  const ask = vi.fn(async () => true);
  setUnsentAsker(ask);
  const send = server();
  expect(await askingUnsent("d1", send, question)).toBe("проведён");
  expect(ask).toHaveBeenCalledWith("«Склад» не на связи");
  expect(await askingUnsent("d1", send, question)).toBe("проведён");
  expect(ask).toHaveBeenCalledTimes(1);
  await askingUnsent("d2", server(), question);
  expect(ask).toHaveBeenCalledTimes(2);
});

test("отказ останавливает действие, другая ошибка доходит как есть", async () => {
  setUnsentAsker(async () => false);
  const send = server();
  expect(await askingUnsent("d3", send, question)).toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
  await expect(askingUnsent("d3", () => Promise.reject(new Error("занят")), question)).rejects.toThrow("занят");
});
