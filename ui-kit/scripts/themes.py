#!/usr/bin/env python3
"""Цветовые темы (ТЗ §8.2, ревизия 247; ADR-0045): из 9 цветов темы и смысловых цветов выводит все цветовые токены
ui-kit и записывает их в src/themes.css. Запуск: python3 -I ui-kit/scripts/themes.py (из корня репозитория).
Значения таблицы — как в ТЗ; производные (наведение, нажатие, рамки полей, вторичный текст) — смесью этих цветов,
с проверкой контраста WCAG AA (тот же расчёт проверяет src/tokens.test.ts)."""
from pathlib import Path

# id, название, тёмная?, фон, поверхность, текст, второстепенный, основной, текст на основном, касса, граница, выделение
THEMES = [
    ("classic", "Классика", False, "#F4F2ED #FFFFFF #1F2421 #676C68 #2F6B5E #FFFFFF #B8382F #E3E0D8 #E4EEEA"),
    ("graphite", "Графит", True, "#2B2F33 #363B40 #ECEAE4 #AFB5B9 #6DB39E #10211C #CE493C #474D53 #3B4A45"),
    ("sea", "Морская", False, "#F1F5F8 #FFFFFF #1C2733 #5D6B79 #2D6A9F #FFFFFF #C2453A #DCE4EB #E3EDF6"),
    ("caramel", "Карамель", False, "#F8F3EA #FFFDF8 #2A2118 #746656 #8C5A2E #FFFFFF #B7402F #E8DFD0 #F1E6D6"),
    ("dusk", "Сумерки", True, "#252C38 #303947 #E7EBF0 #A9B3BF #7FB2E5 #0F1B28 #D73D2E #404A5A #34465C"),
    ("lilac", "Сирень", False, "#F5F3F9 #FFFFFF #231F2B #6C6577 #6A4C9C #FFFFFF #B83A4A #E2DDEC #ECE6F5"),
    ("forest", "Лес", False, "#EEF4EF #FFFFFF #17251C #5B6B60 #1F6B3A #FFFFFF #B8382F #D6E3D9 #DCEBE0"),
]
# Смысловые цвета (текст, плашка): светлые темы / тёмные темы; точка «нет связи».
SEMANTIC = {
    False: {"ok": ("#1E6B45", "#E2F2E8"), "draft": ("#4F534F", "#ECECE7"), "danger": ("#B3261E", "#FBEBEB"),
            "warn": ("#8A4208", "#FDF1E4"), "offline": "#C5221F"},
    True: {"ok": ("#86D9A8", "#21392C"), "draft": ("#C9CDD1", "#3F454B"), "danger": ("#FF9A8F", "#4A2A28"),
           "warn": ("#F2B972", "#47361F"), "offline": "#FF6B5E"},
}


def rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def hexc(c):
    return "#%02x%02x%02x" % tuple(max(0, min(255, round(x))) for x in c)


def mix(a, b, t):
    """t — доля b."""
    a, b = rgb(a), rgb(b)
    return hexc([a[i] * (1 - t) + b[i] * t for i in range(3)])


def lum(h):
    def ch(c):
        s = c / 255
        return s / 12.92 if s <= 0.03928 else ((s + 0.055) / 1.055) ** 2.4
    r, g, b = (ch(x) for x in rgb(h))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(a, b):
    x, y = sorted([lum(a), lum(b)], reverse=True)
    return (x + 0.05) / (y + 0.05)


def toward(c, target, bgs, ratio):
    """Сдвигает цвет к `target`, пока он не наберёт `ratio` на каждом из фонов."""
    t = 0.0
    out = c
    while any(contrast(out, b) < ratio for b in bgs) and t < 1:
        t += 0.02
        out = mix(c, target, t)
    return out


def derive(dark, bg, su, tx, mu, ac, on, rk, ln, sel):
    s = SEMANTIC[dark]
    edge = "#ffffff" if dark else "#000000"
    soft = mix(bg, su, 0.5)
    hover = mix(bg, ln, 0.5)
    row_hover = mix(sel, su, 0.5)
    accent_ink = toward(ac, edge, [su, bg, hover, row_hover], 4.5)
    t = {
        "ground": bg, "surface": su, "soft": soft, "soft-line": ln, "seg": mix(bg, ln, 0.6),
        "row-hover": row_hover, "row-selected": sel, "surface-2": mix(su, bg, 0.5),
        "ink": tx, "ink-2": mix(tx, mu, 0.45), "muted": mu, "faint": mix(mu, su, 0.15),
        "line": ln, "line-soft": mix(ln, su, 0.5),
        # Рамка поля ввода и элементов выбора — не ниже 3:1 к поверхности и фону (ТЗ ревизии 247).
        "line-strong": toward(ln, tx, [su, bg], 3.0),
        "accent": ac, "accent-hover": mix(ac, edge, 0.18), "on-accent": on, "accent-ink": accent_ink,
        "accent-soft": sel, "accent-soft-ink": toward(accent_ink, edge, [sel], 4.5),
        "rmk": rk, "rmk-strong": mix(rk, "#000000", 0.15), "on-rmk": "#ffffff",
        "ok": s["ok"][0], "ok-soft": s["ok"][1], "draft": s["draft"][0], "draft-soft": s["draft"][1],
        "danger": s["danger"][0], "danger-soft": s["danger"][1],
        "danger-strong": "#c0392b" if dark else "#b3261e", "on-danger": "#ffffff",
        "warn": s["warn"][0], "warn-soft": s["warn"][1], "offline": s["offline"],
        "row-error": mix(s["danger"][1], su, 0.5),
        "info": "#a9c0f5" if dark else "#24418a", "info-soft": "#1b2643" if dark else "#e8eef9",
        "neutral-soft": mix(bg, ln, 0.4), "key": mix(bg, ln, 0.7), "hover": hover,
        "tooltip-bg": tx, "tooltip-ink": su,
        "accent-press": mix(sel, ac, 0.15),
    }
    if dark:
        t.update({
            "shadow-pop": "0 12px 32px rgba(0, 0, 0, 0.5)", "scrim": "rgba(0, 0, 0, 0.6)", "scrim-soft": "rgba(0, 0, 0, 0.55)",
            "shadow-low": "0 1px 2px rgba(0, 0, 0, 0.4)", "shadow-paper": "0 2px 10px rgba(0, 0, 0, 0.5)",
            "shadow-menu": "0 8px 24px rgba(0, 0, 0, 0.5)", "shadow-dialog": "0 24px 60px rgba(0, 0, 0, 0.6)",
            "shadow-panel": "-8px 0 24px rgba(0, 0, 0, 0.5)", "shadow-drawer": "8px 0 24px rgba(0, 0, 0, 0.5)",
            "shadow-dock": "0 -6px 16px rgba(0, 0, 0, 0.4)", "fade-edge": "rgba(0, 0, 0, 0.4)",
        })
    else:
        t.update({
            "shadow-pop": "0 12px 32px rgba(0, 0, 0, 0.16)", "scrim": "rgba(27, 27, 25, 0.45)", "scrim-soft": "rgba(20, 20, 18, 0.32)",
            "shadow-low": "0 1px 2px rgba(0, 0, 0, 0.08)", "shadow-paper": "0 2px 10px rgba(0, 0, 0, 0.12)",
            "shadow-menu": "0 8px 24px rgba(0, 0, 0, 0.16)", "shadow-dialog": "0 24px 60px rgba(0, 0, 0, 0.3)",
            "shadow-panel": "-8px 0 24px rgba(0, 0, 0, 0.12)", "shadow-drawer": "8px 0 24px rgba(0, 0, 0, 0.16)",
            "shadow-dock": "0 -6px 16px rgba(0, 0, 0, 0.06)", "fade-edge": "rgba(0, 0, 0, 0.12)",
        })
    return t


def main():
    root = Path(__file__).resolve().parent.parent
    out = ["/* Создано ui-kit/scripts/themes.py по таблице тем ТЗ §8.2 (ревизия 247; ADR-0045). Не править руками. */", ""]
    for i, (tid, name, dark, vals) in enumerate(THEMES):
        t = derive(dark, *vals.lower().split())
        # Образец темы на плитке выбора берёт значения своей темы, а не текущей.
        sample = f".uk-theme-sample[data-theme=\"{tid}\"]"
        sel = (":root,\n" if i == 0 else "") + f":root[data-theme=\"{tid}\"],\n{sample}"
        out.append(f"/* {name}{' (тёмная)' if dark else ''} */")
        out.append(sel + " {")
        out += [f"  --{k}: {v};" for k, v in t.items()]
        out.append(f"  color-scheme: {'dark' if dark else 'light'};")
        out.append("}")
        out.append("")
    (root / "src" / "themes.css").write_text("\n".join(out), encoding="utf-8")
    print("themes:", len(THEMES))


if __name__ == "__main__":
    main()
