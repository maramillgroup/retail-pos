"""Штрихкоды этикеток с печатных снимков читаются программой (ADR-0025): zxing-cpp находит EAN-13 на каждом
снимке из e2e/screenshots/labels-print/ и сверяет с кодом товара (expected.json: файл → код)."""

import json
import sys
from pathlib import Path

import zxingcpp
from PIL import Image

DIR = Path(__file__).parent / "screenshots" / "labels-print"


def main() -> int:
    expected = json.loads((DIR / "expected.json").read_text(encoding="utf-8"))
    if not expected:
        print("нет снимков этикеток")
        return 1
    bad = 0
    for name, code in sorted(expected.items()):
        found = [r for r in zxingcpp.read_barcodes(Image.open(DIR / name)) if r.format == zxingcpp.BarcodeFormat.EAN13]
        got = found[0].text if found else None
        ok = got == code
        bad += 0 if ok else 1
        print(f"{'✓' if ok else '✗'} {name}: ожидался {code}, прочитан {got}")
    print(f"прочитано верно: {len(expected) - bad} из {len(expected)}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
