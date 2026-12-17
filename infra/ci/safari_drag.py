"""Перетаскивание в настоящем Safari на macOS (тот же WebKit, что окно программы на Mac) через safaridriver.

Движения мыши идут через сам Safari (WebDriver Actions), а не через имитацию Playwright, которая обходит HTML5
drag-and-drop. Витрина ui-kit, сцена «Перетаскивание»: столбец «Сумма закупа» тянется на место «Даты», фото 3 — на
место фото 1. Результат — safari-drag.json; запись экрана делает workflow. Без сторонних библиотек.
Запуск: python3 infra/ci/safari_drag.py http://127.0.0.1:4175/?s=Drag
"""
import json
import sys
import time
import urllib.request

WD = "http://127.0.0.1:4444"


def call(method, path, body=None):
    req = urllib.request.Request(WD + path, method=method, data=None if body is None else json.dumps(body).encode(), headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read() or b"{}").get("value")


def js(sid, script):
    return call("POST", f"/session/{sid}/execute/sync", {"script": script, "args": []})


def drag(sid, a, b):
    """Нажать в точке a, отойти на 6 px, плавно довести до b, отпустить — координаты окна (viewport)."""
    actions = [
        {"type": "pointerMove", "duration": 0, "x": int(a[0]), "y": int(a[1]), "origin": "viewport"},
        {"type": "pointerDown", "button": 0},
        {"type": "pause", "duration": 150},
        {"type": "pointerMove", "duration": 200, "x": int(a[0]), "y": int(a[1]) + 6, "origin": "viewport"},
        {"type": "pointerMove", "duration": 700, "x": int(b[0]), "y": int(b[1]), "origin": "viewport"},
        {"type": "pause", "duration": 300},
        {"type": "pointerUp", "button": 0},
    ]
    call("POST", f"/session/{sid}/actions", {"actions": [{"type": "pointer", "id": "mouse", "parameters": {"pointerType": "mouse"}, "actions": actions}]})
    call("DELETE", f"/session/{sid}/actions")


CENTER = """const el = %s; if (!el) return null; const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];"""
ROW = "[...document.querySelectorAll('.uk-cols__row')].find(r => r.innerText.includes('%s'))"


def main(url):
    sid = call("POST", "/session", {"capabilities": {"alwaysMatch": {"browserName": "safari"}}})["sessionId"]
    result = {"url": url}
    try:
        call("POST", f"/session/{sid}/window/rect", {"x": 0, "y": 0, "width": 1280, "height": 860})
        call("POST", f"/session/{sid}/url", {"url": url})
        time.sleep(2)
        heads = "return [...document.querySelectorAll('table thead th')].map(t => t.innerText.trim())"
        result["columns_before"] = js(sid, heads)
        js(sid, "document.querySelector('button[aria-label^=\"Столбцы\"]').click(); return 1")
        time.sleep(1)
        grip = js(sid, CENTER % (ROW % "Сумма закупа" + "?.querySelector('.uk-cols__grip')"))
        target = js(sid, CENTER % (ROW % "Дата"))
        drag(sid, grip, target)
        time.sleep(1)
        result["columns_after"] = js(sid, heads)
        result["columns_ok"] = result["columns_after"] == ["№", "Сумма закупа", "Дата", "Кол-во"]
        js(sid, "document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})); window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})); return 1")
        time.sleep(1)
        src = "return [...document.querySelectorAll('.uk-photos [data-photo] img')].map(i => i.getAttribute('src').slice(-30))"
        result["photos_before"] = js(sid, src)
        drag(sid, js(sid, CENTER % "document.querySelector('[data-photo=\"3\"]')"), js(sid, CENTER % "document.querySelector('[data-photo=\"1\"]')"))
        time.sleep(1)
        result["photos_after"] = js(sid, src)
        result["photos_ok"] = result["photos_after"][0] == result["photos_before"][2]
    finally:
        call("DELETE", f"/session/{sid}")
    print(json.dumps(result, ensure_ascii=False, indent=1))
    with open("safari-drag.json", "w") as f:
        json.dump(result, f, ensure_ascii=False, indent=1)
    sys.exit(0 if result.get("columns_ok") and result.get("photos_ok") else 1)


if __name__ == "__main__":
    main(sys.argv[1])
