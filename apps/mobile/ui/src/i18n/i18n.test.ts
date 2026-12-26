import { describe, expect, it } from "vitest";
import { STRINGS } from "@desktop/i18n";
import { kk } from "./kk";
import { ru } from "./ru";
import { WORDS } from "./words";

const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("строки телефона", () => {
  it("каждая есть на русском и казахском, подстановки совпадают", () => {
    expect(Object.keys(kk).sort()).toEqual(Object.keys(ru).sort());
    const keys = Object.keys(ru) as (keyof typeof ru)[];
    expect(keys.filter((k) => !ru[k].trim() || !kk[k].trim() || vars(ru[k]).join() !== vars(kk[k]).join())).toEqual([]);
  });

  it("не перекрывают строки программы для компьютера", () => {
    expect(Object.keys(ru).filter((k) => k in STRINGS.ru && !k.startsWith("m."))).toEqual([]);
  });

  it("слова телефона вместо «компьютера» — на обоих языках, с теми же подстановками", () => {
    expect(Object.keys(WORDS.kk).sort()).toEqual(Object.keys(WORDS.ru).sort());
    const keys = Object.keys(WORDS.ru) as (keyof typeof WORDS.ru)[];
    expect(keys.filter((k) => vars(WORDS.ru[k] ?? "").join() !== vars(WORDS.kk[k] ?? "").join())).toEqual([]);
  });
});
