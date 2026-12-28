import { cleanRoleName, roleNameError } from "./roleName";

const roles = [
  { role_id: "o", code: "owner" as const, name: "Хозяйка" },
  { role_id: "s", code: "seller" as const, name: "Продавец" },
  { role_id: "c", code: "custom" as const, name: "Старший кассир" },
];

describe("Название роли не повторяется (ADR-0116)", () => {
  it("без учёта регистра и лишних пробелов", () => {
    expect(cleanRoleName("  Старший   кассир ")).toBe("Старший кассир");
    expect(roleNameError(" старший   КАССИР ", roles)).toBe("Роль «Старший кассир» уже есть — выберите другое название");
    expect(roleNameError("Старший кассир", roles, "c")).toBeNull();
    expect(roleNameError("  ", roles)).toBe("Введите название роли");
  });

  it("«Владелец» занято, даже когда роль владельца названа иначе", () => {
    expect(roleNameError("владелец", roles)).toBe("«владелец» — название роли владельца, выберите другое");
    expect(roleNameError("Владелец", roles, "o")).toBeNull();
  });
});
