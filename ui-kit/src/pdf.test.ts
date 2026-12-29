import { describe, expect, it } from "vitest";
import { pageCuts, pdfFile } from "./pdf";

describe("страницы PDF на телефоне (ADR-0131)", () => {
  const rows = (n: number, h: number) => Array.from({ length: n }, (_, i) => ({ top: i * h, bottom: (i + 1) * h }));
  it("помещается целиком — одна страница", () => {
    expect(pageCuts(80, 100, rows(8, 10))).toEqual([80]);
    expect(pageCuts(100, 100, [])).toEqual([100]);
  });
  it("строка таблицы не разрезается: страница кончается перед ней", () => {
    // Строки по 30, страница 100: на каждой три целые строки.
    expect(pageCuts(300, 100, rows(10, 30))).toEqual([90, 180, 270, 300]);
  });
  it("кусок выше страницы режется по её краю, а не зацикливается", () => {
    expect(pageCuts(250, 100, [{ top: 0, bottom: 250 }])).toEqual([100, 200, 250]);
  });
});

describe("файл PDF", () => {
  const latin = (b: Uint8Array) => Array.from(b, (x) => String.fromCharCode(x)).join("");
  it("страниц и картинок столько же, адреса объектов в таблице верные", () => {
    const page = { jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), px: [10, 20] as [number, number], pt: [226.77, 300] as [number, number] };
    const text = latin(pdfFile([page, page]));
    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(text).toContain("/Count 2 /Kids [3 0 R 6 0 R]");
    expect(text).toContain("/MediaBox [0 0 226.77 300.00]");
    const start = Number(/startxref\n(\d+)/.exec(text)?.[1]);
    expect(text.slice(start, start + 4)).toBe("xref");
    const table = [...text.slice(start).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(table).toHaveLength(8);
    table.forEach((at, i) => expect(text.slice(at).startsWith(`${i + 1} 0 obj\n`)).toBe(true));
  });
});
