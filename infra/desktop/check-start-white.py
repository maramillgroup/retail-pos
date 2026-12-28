"""Белого окна при запуске нет (замечание 823): кадры записи экрана `screencapture -v`, начатой раньше программы.

Окно до заставки — цвета программы (#f4f2ed). Белого в кадре не должно стать заметно больше, чем было до запуска, а сам
цвет программы должен появиться: иначе окно в запись не попало и проверка ничего не доказывает.
"""

import subprocess
import sys

import imageio_ffmpeg
import numpy as np

W, H = 480, 270
FPS = 60


def shares(path):
    cmd = [imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-i", path]
    cmd += ["-vf", f"fps={FPS},scale={W}:{H}:flags=area", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]
    raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    for x in np.frombuffer(raw, np.uint8).reshape(-1, H, W, 3):
        ours = np.abs(x.astype(int) - [0xF4, 0xF2, 0xED]).max(2) <= 5
        yield (x.min(2) >= 252).mean(), ours.mean()


bad = False
for path in sys.argv[1:]:
    white, ours = (np.array(v) for v in zip(*shares(path)))
    # Первая секунда — рабочий стол: программа запускается на третьей.
    before = white[:FPS].max()
    shown = ours.max() - ours[:FPS].max()
    grown = white.max() - before
    frames = int((white > before + 0.05).sum())
    ok = grown <= 0.05 and shown > 0.1
    bad |= not ok
    kind = "notice" if ok else "error"
    print(
        f"::{kind}::{path}: кадров {len(white)}, белого до запуска {before:.2f}, прибавилось {grown:.2f} "
        f"(кадров {frames}), цвета программы прибавилось {shown:.2f}, впервые в кадре {int((ours > ours[:FPS].max() + 0.1).argmax())}"
    )
sys.exit(bad)
