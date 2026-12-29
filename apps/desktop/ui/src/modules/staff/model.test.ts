import { DEFAULT_NUMBERS, numberError } from "@retail/ui-kit";
import type { Employee, EmployeeEvent } from "../../api/client";
import { NO_FILTERS, canClose, canEdit, canIssue, discountRules, discountText, eventText, findStaff, hoursText, loginText, loginTime, nowText, rightText } from "./model";

const person = (p: Partial<Employee>): Employee => ({
  user_id: "u1",
  first_name: "Айгерим",
  last_name: "Омарова",
  position: null,
  role_id: "r-seller",
  role_name: "Продавец",
  role_code: "seller",
  registered: false,
  phone: "+77011234567",
  whatsapp: null,
  hired_at: null,
  note: null,
  birth_date: null,
  discount_max_bp: null,
  on_shift: false,
  login_at: null,
  login_device: null,
  badge_at: null,
  pin_temporary: false,
  closed_at: null,
  closed_reason: null,
  scheme: null,
  due: null,
  ...p,
});

const event = (p: Partial<EmployeeEvent>): EmployeeEvent => ({ at: "2026-12-23T09:00:00Z", event: "update", author: "Дарья", confirmed_by: "none", changes: [], reason: null, ...p });

describe("Сотрудники (ADR-0050)", () => {
  it("последний вход: сегодня, вчера, дата", () => {
    const now = new Date(2026, 11, 23, 12, 0);
    expect(loginTime(new Date(2026, 11, 23, 9, 52).toISOString(), now)).toBe("сегодня, 09:52");
    expect(loginTime(new Date(2026, 11, 22, 23, 59).toISOString(), now)).toBe("вчера, 23:59");
    expect(loginTime(new Date(2026, 10, 3, 8, 5).toISOString(), now)).toBe("03.11.2026, 08:05");
    expect(loginText(person({ login_at: new Date(2026, 11, 23, 9, 52).toISOString(), login_device: "Касса" }), now)).toBe("сегодня, 09:52 · Касса");
    expect(loginText(person({}))).toBe("—");
  });

  it("часы — с одним знаком", () => {
    expect([hoursText(570), hoursText(600), hoursText(0)]).toEqual(["9,5", "10", "0"]);
  });

  it("поиск по имени и телефону; без фильтров видны все, отбор — «Доступ», «Сейчас», «Роль»", () => {
    const rows = [person({}), person({ user_id: "u2", first_name: "Татьяна", last_name: null, phone: "+77775550011", on_shift: true }), person({ user_id: "u3", first_name: "Ержан", closed_at: "2026-12-01T00:00:00Z" })];
    const ids = (q: string, f = {}) => findStaff(rows, q, { ...NO_FILTERS, ...f }).map((e) => e.user_id);
    expect(ids("")).toEqual(["u1", "u2", "u3"]);
    expect(ids("", { access: "open" })).toEqual(["u1", "u2"]);
    expect(ids("", { access: "closed" })).toEqual(["u3"]);
    expect(ids("айгерим омар")).toEqual(["u1"]);
    expect(ids("8 701 123", { access: "open" })).toEqual(["u1"]);
    expect(ids("+7 777")).toEqual(["u2"]);
    expect(ids("", { now: "on" })).toEqual(["u2"]);
    expect(ids("", { now: "off", access: "open" })).toEqual(["u1"]);
    expect(ids("", { role: "r-other" })).toEqual([]);
  });

  it("закрытый доступ важнее смены", () => {
    expect([nowText(person({})), nowText(person({ on_shift: true })), nowText(person({ closed_at: "2026-12-01T00:00:00Z" }))]).toEqual(["Не на смене", "На смене", "Доступ закрыт"]);
  });

  it("PIN-код и бейдж владельца — только сам владелец", () => {
    const boss = { user_id: "b", is_owner: true, permissions: ["staff.badges", "staff.edit", "staff.access.close"] };
    const manager = { user_id: "m", is_owner: false, permissions: ["staff.badges", "staff.edit", "staff.access.close"] };
    const owner = person({ user_id: "b", role_code: "owner" });
    expect([canIssue(boss, owner), canIssue(manager, owner), canIssue({ ...boss, user_id: "b2" }, owner)]).toEqual([true, false, false]);
    expect([canIssue(manager, person({})), canIssue(manager, person({ closed_at: "2026-12-01T00:00:00Z" })), canIssue({ ...manager, permissions: [] }, person({}))]).toEqual([true, false, false]);
    expect([canEdit(boss, owner), canEdit(manager, owner), canEdit(manager, person({}))]).toEqual([true, false, true]);
    expect([canClose(boss, person({})), canClose(boss, owner), canClose(manager, person({}))]).toEqual([true, false, false]);
    // Второй владелец из прежних не закрывает доступ тому, кто зарегистрировал магазин (ADR-0115); закрытый раньше — откроет.
    const main = person({ user_id: "u9", role_code: "owner", registered: true });
    expect([canClose(boss, main), canClose(boss, { ...main, closed_at: "2026-12-01T00:00:00Z" })]).toEqual([false, true]);
  });

  it("история: одно изменение — своим именем, несколько — «Изменена карточка», личные данные без значений", () => {
    expect(eventText(event({ changes: [{ field: "position", old: "Продавец", new: "Старший продавец" }] }))).toEqual({ action: "Изменена должность", confirmed: "—", note: "Продавец → Старший продавец" });
    expect(eventText(event({ changes: [{ field: "hired_at", old: null, new: "2025-03-03" }, { field: "personal", old: null, new: null }] }))).toEqual({
      action: "Изменена карточка",
      confirmed: "—",
      note: "Работает с: — → 03.03.2025 · Личные данные",
    });
    expect(eventText(event({ changes: [{ field: "personal", old: null, new: null }] })).note).toBe("—");
    expect(eventText(event({ event: "create", changes: [{ field: "role", old: null, new: "Продавец" }] }))).toEqual({ action: "Принят на работу", confirmed: "—", note: "роль «Продавец»" });
    expect(eventText(event({ event: "close", confirmed_by: "pin", reason: "leave" }))).toEqual({ action: "Доступ закрыт", confirmed: "PIN-код", note: "Длительный отпуск" });
    expect(eventText(event({ event: "close", reason: "Переехал в другой город" })).note).toBe("Переехал в другой город");
    expect(eventText(event({ event: "badge", confirmed_by: "badge" }))).toEqual({ action: "Выпущен новый бейдж", confirmed: "Бейдж", note: "—" });
  });

  it("ручная скидка: предел, выключена и запись в истории (ADR-0055)", () => {
    expect([discountText(1000), discountText(1250), discountText(null)]).toEqual(["до 10 %", "до 12,5 %", "выключена"]);
    const rules = discountRules(DEFAULT_NUMBERS);
    expect([numberError("10", rules), numberError("12,5", rules), numberError("100", rules)]).toEqual([null, null, null]);
    expect(["0", "101", "-5", "abc"].map((v) => numberError(v, rules) === null)).toEqual([false, false, false, false]);
    expect(eventText(event({ changes: [{ field: "discount", old: null, new: "1000" }] }))).toEqual({ action: "Изменена ручная скидка", confirmed: "—", note: "выключена → до 10 %" });
  });
});

test("история: табель, схема и выплата", () => {
  const day = eventText(event({ event: "timesheet", reason: "задержка", changes: [{ field: "day", old: null, new: "2026-12-03" }, { field: "work", old: "10:00–19:30", new: "sick" }] }));
  expect([day.action, day.note]).toEqual(["Исправлен табель", "03.12.2026: 10:00–19:30 → больничный · задержка"]);
  expect(eventText(event({ event: "scheme", changes: [{ field: "valid_from", old: null, new: "2026-12-01" }] })).note).toBe("с 01.12.2026");
  expect(eventText(event({ event: "payout", changes: [{ field: "amount", old: null, new: "-5000000" }] })).note.replace(/\s/g, " ")).toBe("50 000 ₸");
});

const flat = (t: string) => t.replace(/\s/g, " ");

describe("действия в кассе (ADR-0119)", () => {
  it("значение и предел", () => {
    expect(flat(rightText({ code: "pos.return", mode: "allow", max: null }))).toBe("Разрешено");
    expect(flat(rightText({ code: "pos.return", mode: "allow", max: 5_000_000 }))).toBe("Разрешено · до 50 000 ₸");
    expect(flat(rightText({ code: "pos.discount.manual", mode: "allow", max: 1000 }))).toBe("Разрешено · до 10 %");
    expect(flat(rightText({ code: "pos.cash_out", mode: "ask", max: null }))).toBe("С разрешением");
  });
  it("в истории — действие, было и стало", () => {
    const h = { at: "", event: "update", author: "", confirmed_by: "pin", reason: null, changes: [{ field: "right.pos.return", old: "allow", new: "allow 5000000" }] } as unknown as EmployeeEvent;
    expect(eventText(h).action).toBe("Изменено действие в кассе");
    expect(flat(eventText(h).note)).toBe("Возврат: Разрешено → Разрешено · до 50 000 ₸");
  });
});
