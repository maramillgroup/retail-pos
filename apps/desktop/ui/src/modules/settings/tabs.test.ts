import { opensSettings, securityParts, settingsTabs } from "./tabs";

const keys = (can: string[]) => settingsTabs(can).filter((t) => t.href).map((t) => t.key);

describe("вкладки «Настроек» по правам (ADR-0081)", () => {
  it("без раздела «Настройки» — только личные", () => {
    expect(keys(["pos.sell"])).toEqual(["notify", "look"]);
    expect(opensSettings(["pos.sell", "settings.modules"])).toBe(false);
  });

  it("одно право — своя вкладка, она же первая", () => {
    expect(keys(["settings.security"])[0]).toBe("security");
    expect(keys(["settings.roles"])[0]).toBe("roles");
    // «Устройства» — часть того же раздела: с одним этим правом открывается сразу она.
    expect(keys(["settings.devices"])[0]).toBe("security");
    expect(securityParts(["settings.devices"]).map((p) => p.key)).toEqual(["devices"]);
    expect(securityParts(["settings.security", "settings.devices"]).map((p) => p.key)).toEqual(["overview", "login", "devices"]);
    // Порядок — ADR-0112; «Безопасность» по праву «Компания» — ради «Этого компьютера», на телефоне её нет.
    expect(keys(["settings.company"])).toEqual(["company", "general", "customers", "security", "notify", "print", "sync", "look", "history"]);
    expect(securityParts(["settings.company"]).map((p) => p.key)).toEqual(["devices"]);
    expect(settingsTabs(["settings.company"], true).map((t) => t.key)).toEqual(["company", "general", "customers", "notify", "print", "sync", "look", "history"]);
    expect(["settings.devices", "settings.notify", "settings.assistant"].every((p) => opensSettings([p]))).toBe(true);
  });
});
