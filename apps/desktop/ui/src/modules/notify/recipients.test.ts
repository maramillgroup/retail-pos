import { describe, expect, it } from "vitest";
import { levelsText } from "./MyDevices";
import { pickWho, whoOptions, whoText } from "./recipients";

const role = (id: string, name: string, users: string[], closed: string[] = [], allowed = true) => ({ id, name, users: users.map((u) => ({ id: u, name: u })), closed, allowed });
const roles = [role("o", "Владелец", ["Дарья"]), role("m", "Управляющий", ["Марина"]), role("s", "Продавец", ["Асель", "Ерлан"]), role("k", "Кладовщик", ["Олжас"], ["pos.refund"])];
const e = { code: "pos.refund", level: "control", freq: "now", personal: false, everyone: false, roles: ["o"], users: [] as string[] };
const find = (list: ReturnType<typeof whoOptions>, key: string) => list.find((o) => o.key === key);

describe("«Кому» (ADR-0103)", () => {
  it("строка: все, до двух имён, дальше — «и ещё»", () => {
    expect(whoText({ ...e, everyone: true, roles: [] }, roles)).toBe("Все");
    expect(whoText({ ...e, users: ["Асель"] }, roles)).toBe("Владелец, Асель");
    expect(whoText({ ...e, roles: ["o", "m", "s"] }, roles)).toBe("Владелец и ещё 2");
    expect(whoText({ ...e, personal: true }, roles)).toBe("Кто провёл операцию");
  });
  it("нет права на раздел, сотрудник по роли, чужая роль — видны с причиной", () => {
    const list = whoOptions({ ...e, everyone: true, roles: [] }, { roles, whole: true });
    expect(find(list, "role:k")).toMatchObject({ on: false, why: "нет права" });
    expect(find(list, "user:Асель")).toMatchObject({ on: true, why: "по роли" });
    const part = whoOptions(e, { roles: [{ ...roles[0], allowed: false }, roles[2]], whole: false });
    expect(find(part, "all")?.why).toBeTruthy();
    expect(find(part, "role:o")).toMatchObject({ on: true });
    expect(find(part, "role:o")?.why).toBeTruthy();
    expect(find(part, "role:s")?.why).toBeUndefined();
  });
  it("из «Всех» убрали роль — остаются остальные с правом; роль поглощает своих сотрудников", () => {
    expect(pickWho({ ...e, everyone: true, roles: [] }, roles, "role:s")).toEqual({ everyone: false, roles: ["o", "m"], users: [] });
    expect(pickWho({ ...e, users: ["Асель", "Марина"] }, roles, "role:s")).toEqual({ everyone: false, roles: ["o", "s"], users: ["Марина"] });
  });
  it("последнего получателя включённого события не снять", () => {
    expect(typeof pickWho(e, roles, "role:o")).toBe("string");
    expect(pickWho({ ...e, freq: "off" }, roles, "role:o")).toEqual({ everyone: false, roles: [], users: [] });
  });
});

it("категории словами: все — «Всё», ошибки — всегда", () => {
  expect(levelsText(["error", "warning", "control", "confirm", "info", "digest"])).toBe("Всё");
  expect(levelsText(["digest"])).toBe("Ошибки, Сводки");
});
