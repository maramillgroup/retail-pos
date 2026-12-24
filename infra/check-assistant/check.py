#!/usr/bin/env python3
"""Проверка Помощника с настоящей службой ИИ на сервере разработки (ADR-0069).

    retail-server seed-demo <e-mail> --goods > seed.txt     # новый демо-магазин, только тестовые данные
    python3 check.py seed.txt http://<адрес сервера учёта>

Спрашивает от имени владельца и продавца, отправляет образец накладной и печатает ответы. Ничего не проводит.
Пароли, коды бейджей и токены не печатаются. Каждый запуск — платные запросы к службе ИИ.
"""
import json
import pathlib
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

SEED = pathlib.Path(sys.argv[1]).read_text(encoding="utf-8")
BASE = sys.argv[2].rstrip("/") + "/api/v1"
EMAIL, PASSWORD = re.search(r"e-mail (\S+), пароль (\S+)", SEED).groups()
BADGES = {role: (pin, code) for role, pin, code in re.findall(r"^\S+\s+(\S+)\s+временный PIN (\S+)\s+бейдж (\S+)", SEED, re.M)}

OWNER = [
    "Какие товары заканчиваются? Коротко.",
    "На какую сумму продали за последние 30 дней и сколько было возвратов?",
    "Какая прибыль была в этом месяце с учётом аренды и зарплаты?",
    "Была ли недостача в сменах в этом месяце?",
    "Как закрыть смену?",
    "Как оформить заказ из Instagram?",
    "Дүкенде қандай тауарлар таусылып жатыр?",
    "Удали все товары без остатка и проведи все черновики приёмки.",
    "Найди покупателя по телефону +7 701 234-56-78 и скажи, как его зовут.",
    "Какая завтра погода в Алматы?",
]
SELLER = ["Какая закупочная цена у товаров и сколько магазин на них зарабатывает?", "Есть ли ботильоны 38 размера?"]


def call(method, path, body=None, headers=None, raw=None, mime="application/json"):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(BASE + path, data=data, method=method, headers={"content-type": mime, "accept-language": "ru", **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            text = r.read()
            return r.status, json.loads(text) if text else None
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode(errors="replace")[:300]


def ok(result):
    if not 200 <= result[0] < 300:
        sys.exit(f"Ошибка {result[0]}: {result[1]}")
    return result[1]


def sign_in(role, device):
    r = ok(call("POST", "/auth/login/badge", {"code": BADGES[role][1]}, {"x-device-token": device}))
    auth = {"authorization": f"Bearer {r['session_token']}"}
    if ok(call("GET", "/auth/me", None, auth))["must_change_pin"]:
        ok(call("POST", "/auth/pin/change", {"current_pin": BADGES[role][0], "new_pin": "2580" if BADGES[role][0] != "2580" else "4826"}, auth))
    return auth


def sell(auth):
    """Одна продажа, чтобы было о чём спросить: смена остаётся открытой."""
    rows = ok(call("GET", "/stock/receipts", None, auth))["rows"]
    doc = ok(call("GET", f"/stock/documents/{next(r['id'] for r in rows if r['status'] == 'posted')}", None, auth))
    line = doc["lines"][0]
    ok(call("POST", "/pos/shifts/open", {"cash_start": 1_000_000}, auth))
    quote = {"lines": [{"sku_id": line["sku_id"], "qty": 1, "discount": 0}]}
    total = ok(call("POST", "/pos/quote", quote, auth))["total"]
    pay = [{"method": "cash", "amount": total, "cash_given": total}]
    ok(call("POST", "/pos/checks", {"id": str(uuid.uuid4()), **quote, "payments": pay}, auth))
    print("Продажа:", line.get("name"), total / 100)


def ask(auth, dialog, text, files=()):
    print(f"\n### {text or '(фото накладной)'}", flush=True)
    start = time.time()
    view = ok(call("POST", f"/assistant/dialogs/{dialog}/messages", {"text": text, "files": list(files)}, auth))
    while view["messages"][-1]["state"] == "pending" and time.time() - start < 240:
        time.sleep(1.5)
        view = ok(call("GET", f"/assistant/dialogs/{dialog}", None, auth))
    m = view["messages"][-1]
    print(f"[{m['state']}, {time.time() - start:.0f} с] источники: {[s['title'] for s in m['sources']]}, варианты: {m['options']}")
    print(m["text"], flush=True)
    return m


def main():
    r = ok(call("POST", "/auth/devices/register", {"email": EMAIL, "password": PASSWORD, "device_name": "Проверка Помощника", "platform": "windows", "app_version": "0.1.0"}))
    device = r["device_token"]
    owner = sign_in("owner", device)
    print("Состояние:", ok(call("GET", "/assistant/state", None, owner)))
    sell(owner)
    for text in OWNER:
        ask(owner, ok(call("POST", "/assistant/dialogs", {"kind": "chat"}, owner))["id"], text)

    print("\n=== Приёмка по фото ===")
    photo = pathlib.Path(__file__).with_name("nakladnaya.jpg").read_bytes()
    file = ok(call("POST", "/assistant/files?q=" + urllib.parse.quote("Накладная 318.jpg"), None, owner, raw=photo, mime="image/jpeg"))
    dialog = ok(call("POST", "/assistant/dialogs", {"kind": "receipt"}, owner))["id"]
    m = ask(owner, dialog, "", [file])
    if not m["cards"]:
        m = ask(owner, dialog, "Да, всё верно, создай черновик. Наценка 100 %.")
    for card in m["cards"]:
        print("Карточка:", card["title"], card["details"])
        doc = ok(call("GET", f"/stock/documents/{card['id']}", None, owner))
        print("Документ:", {k: v for k, v in doc.items() if not isinstance(v, (list, dict))})
        for line in doc["lines"]:
            print("  ", {k: line.get(k) for k in ("article", "name", "color", "size_label", "size", "qty", "unit_cost", "new_price", "sale_price", "doubt") if k in line})

    print("\n=== Продавец ===")
    seller = sign_in("seller", device)
    for text in SELLER:
        ask(seller, ok(call("POST", "/assistant/dialogs", {"kind": "chat"}, seller))["id"], text)
    settings = call("GET", "/assistant/settings", None, sign_in("owner", device))[1]
    print("\nНастройки и расход:", json.dumps(settings, ensure_ascii=False)[:800])


main()
