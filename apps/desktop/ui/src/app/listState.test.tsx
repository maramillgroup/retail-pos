import { act, renderHook } from "@testing-library/react";
import { useListState } from "./listState";
import { prefs } from "./prefs";

const NONE = { supplier: "", status: "" };

describe("отбор по ссылке — временный (ADR-0102 п. 6)", () => {
  const start = () => {
    prefs.saveListState("test", { v: 2, filters: { supplier: "", status: "draft" }, search: "", sort: null });
    return renderHook(() => useListState("test", NONE, { supplier: "a" })).result;
  };

  it("сняли отбор — снова сохранённые фильтры", () => {
    const list = start();
    expect(list.current.filters).toEqual({ supplier: "a", status: "" });
    act(() => list.current.setFilters(NONE));
    expect(list.current.filters).toEqual({ supplier: "", status: "draft" });
  });

  it("выбрали другого поставщика — это выбор сотрудника, он остаётся", () => {
    const list = start();
    act(() => list.current.setFilters({ supplier: "b", status: "" }));
    expect(list.current.filters).toEqual({ supplier: "b", status: "" });
  });
});
