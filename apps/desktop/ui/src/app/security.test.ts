import { describe, expect, it } from "vitest";
import type { Me } from "../api/generated/Me";
import { withSecurity } from "../api/older";
import { mayStart, needsPin } from "./security";

const security = { autolock_min: 30, phone_lock_min: 0, lock_after_shift: true, pin_attempts: 5, pin_pause_min: 5, confirm: ["pos.return"] };

describe("needsPin", () => {
  const actor = { security, permissions: ["pos.return", "stock.receipt.post"] };
  it("спрашивает, если у роли включён PIN-код", () => expect(needsPin(actor, "return")).toBe(true));
  it("не спрашивает, если PIN-код выключен и право есть", () => expect(needsPin(actor, "receipt")).toBe(false));
  it("спрашивает, если права нет: подтверждает другой сотрудник", () => expect(needsPin(actor, "unpost")).toBe(true));
  it("запрещённое не начинают, без права — начинают с разрешением другого (ADR-0119)", () => {
    expect(mayStart({ denied: ["pos.cash_out"] }, "cash_out")).toBe(false);
    expect(mayStart({ denied: ["pos.cash_out"] }, "cash")).toBe(true);
    expect(mayStart(null, "return")).toBe(true);
  });
  it("сервер старше программы и настроек не прислал — спрашивает, как у нового магазина (замечание 478)", () => {
    const me = withSecurity({ ...actor, security: undefined } as unknown as Me);
    expect(me.security.autolock_min).toBe(30);
    expect(needsPin(me, "return")).toBe(true);
    // Прежние подтверждения магазина читаются как права.
    const old = withSecurity({ ...actor, security: { ...security, confirm: ["cash"] } } as unknown as Me);
    expect(needsPin({ ...old, permissions: ["pos.cash_in_out", "pos.cash_out", "pos.return"] }, "cash_out")).toBe(true);
    expect(needsPin(old, "return")).toBe(false);
    expect(withSecurity({ ...actor, denied: [] } as unknown as Me).security).toBe(security);
  });
  it("настройки ещё не загружены — спрашивает", () => expect(needsPin(null, "receipt")).toBe(true));
});
