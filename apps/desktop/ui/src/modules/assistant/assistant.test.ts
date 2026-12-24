import { describe, expect, it } from "vitest";
import type { AiDialogRow } from "../../api/client";
import { objectHref } from "../notify/notify";
import { chatRows, messageTime } from "./Chat";
import { assistantRoute, handOver, takeHanded } from "./links";
import { wav } from "./voice";

const row = (id: string, at: string, pinned = false): AiDialogRow => ({ id, title: id, kind: "chat", author: null, pinned, at, mine: true }) as AiDialogRow;

describe("Помощник", () => {
  it("адрес открывает нужный экран", () => {
    expect(assistantRoute("#/assistant")).toEqual({ tab: "chat", id: null });
    expect(assistantRoute("#/assistant/chat/7")).toEqual({ tab: "chat", id: "7" });
    expect(assistantRoute("#/assistant/kb/section/stock")).toEqual({ tab: "kb", section: "stock", article: null });
    expect(assistantRoute("#/assistant/kb/article/return")).toEqual({ tab: "kb", section: null, article: "return" });
    expect(assistantRoute("#/assistant/tickets/9")).toEqual({ tab: "tickets", id: "9" });
  });

  it("диалоги — закреплённые, сегодня, вчера, ранее; время ответа — словами", () => {
    const now = new Date(2026, 11, 24, 15, 0);
    const at = (day: number) => new Date(2026, 11, day, 9, 5).toISOString();
    expect(chatRows([row("a", at(1), true), row("b", at(24)), row("c", at(23)), row("d", at(20))], now).map((r) => r.group)).toEqual(["Закреплённые", "Сегодня", "Вчера", "Ранее"]);
    expect(messageTime(at(23), now)).toBe("Вчера, 09:05");
    expect(messageTime(at(20), now)).toBe("20.12, 09:05");
  });

  it("запись микрофона уходит WAV: 16 кГц, моно, 16 бит, без перегрузки", async () => {
    const v = new DataView(await wav(new Float32Array([0, 1, -2])).arrayBuffer());
    expect(v.byteLength).toBe(44 + 6);
    expect(v.getUint32(24, true)).toBe(16_000);
    expect([44, 46, 48].map((i) => v.getInt16(i, true))).toEqual([0, 32_767, -32_767]);
  });

  it("текст для другого экрана отдаётся один раз и только ему", () => {
    handOver("ticket", "не печатает");
    expect(takeHanded("chat")).toBeNull();
    expect(takeHanded("ticket")).toBe("не печатает");
    expect(takeHanded("ticket")).toBeNull();
  });

  it("уведомление открывает обращение и настройки Помощника", () => {
    expect(objectHref({ object_kind: "ticket", object_id: "9" })).toBe("#/assistant/tickets/9");
    expect(objectHref({ object_kind: "assistant", object_id: null })).toBe("#/settings/assist");
  });
});
