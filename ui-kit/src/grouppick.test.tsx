import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GroupList, groupsText, type OptionGroup } from "./grouppick";

afterEach(cleanup);

const groups: OptionGroup[] = [
  { key: "docs", title: "Документы", options: [["create", "Создание"], ["edit", "Изменение"], ["remove", "Удаление"]] },
  { key: "files", title: "Печать и файлы", options: [["print", "Печать"], ["export", "Выгрузка"]] },
];

describe("варианты группами (ADR-0135)", () => {
  it("выбранное словами: группа — названием, много — числом", () => {
    expect(groupsText(groups, "")).toBe("");
    expect(groupsText(groups, "print;export")).toBe("Печать и файлы");
    expect(groupsText(groups, "print;export;edit")).toBe("Печать и файлы, Изменение".split(", ").reverse().join(", "));
    expect(groupsText(groups, "print;create;edit")).toBe("Выбрано: 3");
  });
  it("нажатие на группу отмечает её целиком, второе — снимает", () => {
    const onChange = vi.fn();
    const { rerender } = render(<GroupList label="Тип операции" groups={groups} value="edit" onChange={onChange} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /^Документы/ }));
    expect(onChange).toHaveBeenLastCalledWith("create;edit;remove");
    rerender(<GroupList label="Тип операции" groups={groups} value="create;edit;remove" onChange={onChange} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /^Документы/ }));
    expect(onChange).toHaveBeenLastCalledWith("");
  });
  it("часть группы раскрыта сразу; отмечены все операции — то же, что без отбора", () => {
    const onChange = vi.fn();
    render(<GroupList label="Тип операции" groups={groups} value="create;edit;remove;print" onChange={onChange} />);
    expect(screen.queryByRole("checkbox", { name: "Создание" })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Выгрузка" }));
    expect(onChange).toHaveBeenLastCalledWith("");
  });
});
