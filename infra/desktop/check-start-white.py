"""Белого окна при запуске нет (замечание 823): кадры записи экрана `screencapture -v`, начатой раньше программы.

Смотрим середину экрана, где открывается окно. Первым там должен появиться фон программы (#f4f2ed), а не белый.
Белое после заставки (карточка входа) — не ошибка. Фон не появился — окно в запись не попало, и проверка ничего
не доказывает. Оборванную запись пропускаем: `screencapture` на машинах GitHub иногда зависает.
"""

import subprocess
import sys

import imageio_ffmpeg
import numpy as np

W, H = 480, 270
FPS = 60


def frames(path):
    cmd = [imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-i", path]
    cmd += ["-vf", f"fps={FPS},scale={W}:{H}:flags=area", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]
    run = subprocess.run(cmd, capture_output=True, check=False)
    if run.returncode != 0:
        print(run.stderr.decode(errors="replace").strip()[:300])
        return None
    return np.frombuffer(run.stdout, np.uint8).reshape(-1, H, W, 3)


def kind_of(color):
    """Запись переводит цвета экрана с небольшим сдвигом: фон программы узнаём по светлому тёплому тону."""
    r, g, b = (int(v) for v in color)
    if min(r, g, b) >= 250 and r - b <= 2:
        return "белый"
    if min(r, g, b) >= 225 and r >= g >= b and 3 <= r - b <= 14:
        return "программа"
    return "другое"


def grid(frame):
    """Кадр крупными клетками — в журнал: видно, что было на экране, без скачивания записи."""
    cells = frame[: H // 45 * 45].reshape(H // 45, 45, W // 40, 40, 3)
    return "\n".join("    " + " ".join("%02x%02x%02x" % tuple(c) for c in row) for row in np.median(cells, axis=(1, 3)).astype(int))


bad, read = False, 0
for path in sys.argv[1:]:
    film = frames(path)
    if film is None or len(film) < FPS:
        print(f"::warning::{path}: запись оборвана, не проверена")
        continue
    read += 1
    # Медиана по середине экрана — фон окна: логотип заставки занимает меньше половины области.
    middle = np.median(film[:, H // 4 : H * 3 // 4, W // 4 : W * 3 // 4].reshape(len(film), -1, 3), axis=1).astype(int)
    kinds = [kind_of(c) for c in middle]
    starts = [i for i in range(len(kinds)) if i == 0 or kinds[i] != kinds[i - 1]]
    for i in starts[:12]:
        print(f"{path}: {i / FPS:.2f} с — {kinds[i]} (#{'%02x%02x%02x' % tuple(middle[i])})\n{grid(film[i])}")
    print(f"{path}: последний кадр\n{grid(film[-1])}")
    first = kinds.index("программа") if "программа" in kinds else None
    white = kinds[:first].count("белый")
    ok = first is not None and white == 0
    bad |= not ok
    seen = "фон программы не появился" if first is None else f"фон программы с {first / FPS:.2f} с"
    print(f"::{'notice' if ok else 'error'}::{path}: кадров {len(film)}, {seen}, белых кадров до него {white}")
sys.exit(bad or read == 0)
