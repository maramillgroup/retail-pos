import { opensSettings, settingsTabs } from "./tabs";

const keys = (can: string[]) => settingsTabs(can).filter((t) => t.href).map((t) => t.key);

describe("вкладки «Настроек» по правам (ADR-0081)", () => {
  it("без раздела «Настройки» — только личные", () => {
    expect(keys(["pos.sell"])).toEqual(["notify", "look"]);
    expect(opensSettings(["pos.sell", "settings.modules"])).toBe(false);
  });

  it("одно право — своя вкладка, она же первая", () => {
    expect(keys(["settings.security"])[0]).toBe("security");
    expect(keys(["settings.roles"])[0]).toBe("roles");
    expect(keys(["settings.devices"])[0]).toBe("devices");
    expect(keys(["settings.company"])).toEqual(["company", "notify", "print", "customers", "sync", "look"]);
    expect(["settings.devices", "settings.notify", "settings.assistant"].every((p) => opensSettings([p]))).toBe(true);
  });
});
