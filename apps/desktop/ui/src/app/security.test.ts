import { describe, expect, it } from "vitest";
import type { Me } from "../api/generated/Me";
import { withSecurity } from "../api/older";
import { needsPin } from "./security";

const security = { autolock_min: 30, lock_after_shift: true, pin_attempts: 5, pin_pause_min: 5, confirm: ["return"] };

describe("needsPin", () => {
  const actor = { security, permissions: ["pos.return", "stock.receipt.post"] };
  it("спрашивает отмеченное в настройках", () => expect(needsPin(actor, "return")).toBe(true));
  it("не спрашивает неотмеченное, если право есть", () => expect(needsPin(actor, "receipt")).toBe(false));
  it("спрашивает, если права нет: подтверждает другой сотрудник", () => expect(needsPin(actor, "unpost")).toBe(true));
  it("«Удаление товара из чека» — только по настройке", () => {
    expect(needsPin(actor, "remove_line")).toBe(false);
    expect(needsPin({ ...actor, security: { ...security, confirm: ["remove_line"] } }, "remove_line")).toBe(true);
  });
  it("сервер старше программы и настроек не прислал — спрашивает, как у нового магазина (замечание 478)", () => {
    const me = withSecurity({ ...actor, security: undefined } as unknown as Me);
    expect(me.security.autolock_min).toBe(30);
    expect(needsPin(me, "return")).toBe(true);
    expect(withSecurity(actor as unknown as Me).security).toBe(security);
  });
  it("настройки ещё не загружены — спрашивает", () => expect(needsPin(null, "receipt")).toBe(true));
});
