// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ConfirmPeopleContext, type ConfirmPeople } from "@retail/ui-kit";
import { ActorContext, PosActionConfirm } from "./security";

// Окно подтверждения в кассе: кто выполняет, чей предел, кто может разрешить (ADR-0142).
const RIGHT = "pos.discount.manual";
const security = { autolock_min: 30, phone_lock_min: 0, lock_after_shift: false, pin_attempts: 5, pin_pause_min: 5, confirm: [RIGHT] };
const daria = { id: "d", label: "Дарья Ф. — Владелец", name: "Дарья Ф.", rights: [RIGHT, "owner"], discount_max: 10_000, return_max: null };
const marat = { id: "m", label: "Марат К. — Управляющий", name: "Марат К.", rights: [RIGHT], discount_max: 1000, return_max: null };
const tanya = { id: "t", label: "Татьяна П. — Продавец", name: "Татьяна П.", rights: [], discount_max: null, return_max: null };

const show = (me: ConfirmPeople["people"][number], people: ConfirmPeople["people"], need: number, loading = false) =>
  render(
    <ActorContext.Provider value={{ security, permissions: me.rights ?? [] }}>
      <ConfirmPeopleContext.Provider value={{ people, me: me.id, loading, refresh: () => {} }}>
        <PosActionConfirm
          group="discount"
          need={need}
          title="Ручная скидка"
          text="Туфли: скидка 2 000 ₸."
          okLabel="Применить"
          ask={{ session: "s", title: "Скидка", lines: [], amount: 200_000, percent_bp: need }}
          onConfirm={vi.fn()}
          onClose={vi.fn()}
        />
      </ConfirmPeopleContext.Provider>
    </ActorContext.Provider>,
  );
const send = () => screen.queryByRole("button", { name: "Отправить запрос на телефон" });
const text = () => (screen.getByRole("dialog").textContent ?? "").replace(/\u00a0|\u2060/g, " ");

afterEach(cleanup);

test("право и предел есть: названо, кто делает скидку, запроса на телефон нет", () => {
  show(daria, [daria, marat, tanya], 2000);
  expect(text()).toContain("Выполняет: Дарья Ф.");
  expect(text()).not.toContain("Могут разрешить");
  expect(send()).toBeNull();
  expect(screen.getByLabelText("PIN-код")).toBeTruthy();
});

test("права нет: разрешить может только тот, чей предел достаточен", () => {
  show(tanya, [daria, marat, tanya], 2000);
  expect(text()).toContain("Выполняет: Татьяна П.");
  expect(text()).toContain("Действие не разрешено");
  expect(text()).toContain("Могут разрешить: Дарья Ф.");
  expect(text()).not.toContain("Марат");
  expect(send()).toBeTruthy();
});

test("больше своего предела: назван предел, сам себе не разрешает", () => {
  show(marat, [daria, marat, tanya], 1001);
  expect(text()).toContain("Предел скидки: 10 %");
  expect(text()).toContain("Могут разрешить: Дарья Ф.");
  expect(text()).not.toContain("Марат К. — Управляющий");
  expect(send()).toBeTruthy();
});

test("ровно предел — решает сам", () => {
  show(marat, [daria, marat, tanya], 1000);
  expect(text()).not.toContain("Предел скидки");
  expect(send()).toBeNull();
});

test("разрешить некому: ни запроса, ни PIN-кода", () => {
  show(tanya, [marat, tanya], 2000);
  expect(text()).toContain("Разрешить некому");
  expect(send()).toBeNull();
  expect(screen.queryByLabelText("PIN-код")).toBeNull();
  expect(screen.queryByRole("button", { name: "Применить" })).toBeNull();
});

test("список сотрудников не загружен — запрос доступен, отвечает сервер", () => {
  show(tanya, [{ id: "t", label: "Татьяна П. — Продавец", name: "Татьяна П." }], 2000, true);
  expect(text()).not.toContain("Разрешить некому");
  expect(send()).toBeTruthy();
});
