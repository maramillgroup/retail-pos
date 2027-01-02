"""Итог проверки «Печать и файлы на macOS»: PDF печати этикеток и файлы, сохранённые через окно «Сохранить как».

Печать: размер каждой страницы в мм, одна этикетка на страницу (страниц столько же, сколько этикеток), нет пустых
страниц, содержимое не упирается в край (не обрезано). Лист A4: размер 210 × 297, страниц по вместимости листа,
штрихкодов в тексте столько же, сколько этикеток. Файлы: есть в папке, открываются (openpyxl), у шаблона два листа.
Запуск: python3 check_print_save.py <папка итога> <журнал программы> <папка сохранения>; пишет report.md и
report.json, код выхода 1 при любой ошибке.
"""
import glob
import json
import math
import os
import re
import sys
import unicodedata

import openpyxl

OUT, LOG, SAVED = sys.argv[1:4]
SIZES = {"thermal-Классика": (58, 40), "thermal-Компактная": (40, 30), "a4-Классика": (210, 297), "sheet-книжный": (210, 297), "sheet-альбомный": (297, 210)}
A4_PER_SHEET = {"Классика": 21}  # лист 3 × 7 наклеек 70 × 42,3 мм (ADR-0025)
TOL = 0.6  # мм
EDGE = 0.3  # мм: ближе к краю — похоже на обрезку

log = open(LOG, encoding="utf-8", errors="replace").read()
rows, ok = [], True


def check(name, good, fact):
    global ok
    ok = ok and good
    rows.append((name, "да" if good else "НЕТ", fact))


m = re.search(r"ожидание печати: (\[.*\])", log)
check("сценарий в программе дошёл до печати", bool(m), "журнал программы" if m else "нет строки «ожидание печати» в журнале")
prints = json.loads(m.group(1)) if m else []
check("сценарий в программе дошёл до конца", "ГОТОВО" in log, (re.search(r"ОШИБКА.*", log) or [""])[0] or "строка «ГОТОВО» в журнале")

for p in prints:
    key = f"{p['printer']}-{p['kind']}"
    w, h = SIZES[key]
    title = (
        f"{p['file']}: {p['line']}"
        if p["printer"] == "sheet"
        else f"{p['file']}: {p['kind']}, {'термопринтер' if p['printer'] == 'thermal' else 'лист A4'}, этикеток {p['total']}"
    )
    path = os.path.join(OUT, p["file"].replace(".pdf", ".json"))
    if not os.path.exists(path):
        check(f"{title} — PDF создан", False, "файла нет")
        continue
    pages = json.load(open(path))["pages"]
    for pg in pages:  # цифры штрихкода в тексте PDF идут через пробел: «2 0 0 0 …»
        pg["text"] = re.sub(r"(?<=\d) (?=\d)", "", pg["text"])
    sizes = sorted({(pg["width_mm"], pg["height_mm"]) for pg in pages})
    check(f"{title} — размер страницы {w} × {h} мм", all(abs(pg["width_mm"] - w) <= TOL and abs(pg["height_mm"] - h) <= TOL for pg in pages),
          "в PDF: " + ", ".join(f"{a} × {b} мм" for a, b in sizes))
    if p["printer"] == "sheet":
        check(f"{title} — есть страницы, нет пустых", bool(pages) and all(pg.get("ink", 0) > 0 for pg in pages), f"страниц: {len(pages)}")
        if p.get("pages"):
            check(f"{title} — на бумаге столько же", len(pages) == p["pages"] and p["pages"] > 1, f"в PDF страниц: {len(pages)}")
            last = re.sub(r"\s+", " ", pages[-1]["text"]) if pages else ""
            check(f"{title} — номер последней страницы", f"Страница {p['pages']} из {p['pages']}" in last, last[-60:])
        m0 = pages[0].get("margin_mm", {}) if pages else {}
        check(f"{title} — поля слева и сверху около 20 мм", 18 <= m0.get("left", 0) <= 26 and 18 <= m0.get("top", 0) <= 26,
              f"от края до текста: слева {m0.get('left', 0):.1f} мм, сверху {m0.get('top', 0):.1f} мм")
        continue
    want = p["total"] if p["printer"] == "thermal" else math.ceil(p["total"] / A4_PER_SHEET[p["kind"]])
    check(f"{title} — страниц {want}" + (" (одна этикетка на страницу)" if p["printer"] == "thermal" else ""), len(pages) == want, f"в PDF страниц: {len(pages)}")
    blank = [pg["page"] for pg in pages if pg.get("ink", 0) == 0]
    check(f"{title} — нет пустых страниц", not blank, "пустые: " + ", ".join(map(str, blank)) if blank else "пустых нет")
    codes = sum(len(re.findall(r"\b\d{13}\b", pg["text"])) for pg in pages)
    check(f"{title} — штрихкодов цифрами {p['total']}", codes == p["total"], f"в тексте PDF: {codes}")
    if p["printer"] == "thermal":
        per = [len(re.findall(r"\b\d{13}\b", pg["text"])) for pg in pages]
        check(f"{title} — на каждой странице одна этикетка", all(n == 1 for n in per), "штрихкодов по страницам: " + ", ".join(map(str, per[:12])) + ("…" if len(per) > 12 else ""))
    edge = [f"с. {pg['page']}: {min(pg['margin_mm'].values()):.1f} мм" for pg in pages if "margin_mm" in pg and min(pg["margin_mm"].values()) < EDGE]
    check(f"{title} — ничего не упирается в край (не обрезано)", not edge, "; ".join(edge[:6]) if edge else "у всех страниц поле от содержимого до края ≥ 0,3 мм")


def saved(ext):
    """Файлы с этим расширением, кроме шаблона: имя списка с датой программа задаёт сама."""
    names = [unicodedata.normalize("NFC", os.path.basename(x)) for x in glob.glob(os.path.join(SAVED, f"*.{ext}"))]
    return sorted(n for n in names if n != TEMPLATE)


TEMPLATE = "шаблон_приёмки.xlsx"
for fname, sheets in ((TEMPLATE, 2), (next(iter(saved("xlsx")), None), None)):
    if not fname:
        check("Excel списка приёмок — файл появился после «Save»", False, "нет файла")
        continue
    path = os.path.join(SAVED, fname)
    found = os.path.exists(path)
    check(f"{fname} — файл появился после «Save»", found, path if found else "нет файла; в папке: " + ", ".join(os.path.basename(x) for x in glob.glob(os.path.join(SAVED, "*.xlsx"))))
    if not found:
        continue
    try:
        book = openpyxl.load_workbook(path)
        names = book.sheetnames
        filled = sum(1 for ws in book.worksheets for r in ws.iter_rows(values_only=True) if any(v not in (None, "") for v in r))
        check(f"{fname} — открывается в Excel-формате", True, f"листы: {', '.join(names)}; непустых строк: {filled}")
        if sheets:
            check(f"{fname} — листов {sheets}", len(names) == sheets, f"листов: {len(names)}")
        else:
            check(f"{fname} — есть строки приёмок", filled > 2, f"непустых строк: {filled}")
    except Exception as e:  # noqa: BLE001 — любая ошибка чтения = файл не открывается
        check(f"{fname} — открывается в Excel-формате", False, str(e))

pdf_name = next(iter(saved("pdf")), None)
ok_file = bool(pdf_name) and open(os.path.join(SAVED, pdf_name), "rb").read(5) == b"%PDF-"
check("PDF списка приёмок — файл появился после «Save»", ok_file, pdf_name if ok_file else "нет файла или это не PDF")

md = ["| Проверка | Итог | Факт |", "| --- | --- | --- |"] + [f"| {a} | {b} | {c} |" for a, b, c in rows]
open(os.path.join(OUT, "report.md"), "w").write("\n".join(md) + "\n")
json.dump({"ok": ok, "rows": rows}, open(os.path.join(OUT, "report.json"), "w"), ensure_ascii=False, indent=1)
print("\n".join(md))
sys.exit(0 if ok else 1)
