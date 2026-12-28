import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CodeScanner } from "./CodeScanner";

const frame = vi.hoisted(() => ({ code: null as string | null }));
vi.mock("./camera", () => ({
  hasCamera: () => true,
  cameraUnderPage: () => false,
  openPhoneSettings: null,
  openCamera: () =>
    Promise.resolve({
      next: () => new Promise<string | null>((r) => setTimeout(() => r(frame.code), 120)),
      stop: () => undefined,
    }),
}));

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("сканер подряд", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    frame.code = null;
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  // Замечание 969: сервер искал товар дольше полутора секунд — та же коробка считалась ещё раз.
  it("коробка в кадре считается один раз, даже когда сервер отвечает медленно", async () => {
    const got: string[] = [];
    const onCode = async (code: string) => {
      got.push(code);
      await new Promise((r) => setTimeout(r, 4000));
    };
    render(<CodeScanner title="Сканер" many onCode={onCode} onClose={() => undefined} />);
    frame.code = "2000000000015";
    await pass(15000);
    expect(got).toEqual(["2000000000015"]);
    frame.code = "2000000000022";
    await pass(5000);
    expect(got).toEqual(["2000000000015", "2000000000022"]);
  });

  it("коробку убрали и поднесли снова — считается ещё раз", async () => {
    const got: string[] = [];
    render(<CodeScanner title="Сканер" many onCode={(code) => void got.push(code)} onClose={() => undefined} />);
    frame.code = "2000000000015";
    await pass(1000);
    frame.code = null;
    await pass(2000);
    frame.code = "2000000000015";
    await pass(1000);
    expect(got).toEqual(["2000000000015", "2000000000015"]);
  });
});
