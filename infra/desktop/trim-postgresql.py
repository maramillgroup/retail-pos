#!/usr/bin/env python3
"""Урезает архив PostgreSQL для сервера на ПК (ADR-0047 п. 5, ADR-0044 п. 1).

Остаётся: сервер `postgres`, `initdb`, `pg_ctl`, `pg_dump`, `pg_restore`, библиотеки, от которых они зависят, модули
plpgsql и словари поиска (их грузит initdb), расширение pg_trgm (поиск товаров), ICU для ru / kk, данные `share` (часовые пояса, словари, шаблоны initdb),
лицензии. Убирается: JIT (LLVM и биткод), Python, заголовки, pgxs, документация, переводы, прочие программы и
расширения. После урезания проверяется, что каждая оставшаяся программа и библиотека ссылается только на то, что
осталось (Mach-O и PE разбираются здесь же, без сторонних пакетов).

Запуск: trim-postgresql.py <архив.tar.gz> — архив перезаписывается на месте; печатает размеры до и после.
"""

from __future__ import annotations

import io
import os
import struct
import sys
import tarfile

KEEP_BIN = {"postgres", "initdb", "pg_ctl", "pg_dump", "pg_restore"}
# Модули, которые грузит сам сервер: язык plpgsql (initdb), словари полнотекстового поиска (initdb), кодировки;
# pg_trgm — поиск товаров (миграция 120001).
KEEP_MODULES = ("plpgsql", "dict_snowball", "utf8_and_", "euc_", "latin", "cyrillic_and_mic", "libpqwalreceiver",
                "pg_trgm")
DROP_DIRS = ("include/", "lib/bitcode/", "lib/pgxs/", "lib/pkgconfig/", "lib/python", "bin/DLLs/", "bin/Lib/",
             "share/doc/", "share/man/", "share/locale/", "share/extension/")


def basename(p: str) -> str:
    return p.rsplit("/", 1)[-1]


def stem(name: str) -> str:
    for ext in (".exe", ".dll", ".dylib", ".so"):
        if name.endswith(ext):
            return name[: -len(ext)]
    return name


def keep(path: str, top: str) -> bool:
    rel = path[len(top) + 1 :] if path.startswith(top + "/") else path
    if rel in ("", top) or "/" not in rel and not rel.startswith(("bin", "lib", "share")):
        return True  # верхняя папка, манифесты, лицензии
    if rel.startswith("dependency-notices"):
        return True
    if rel.startswith("share/extension/"):
        return basename(rel).startswith(("plpgsql", "pg_trgm"))
    if any(rel.startswith(d) for d in DROP_DIRS):
        return False
    name = basename(rel)
    low = name.lower()
    if any(x in low for x in ("llvm", "python", "plpython", "ecpg", "pgtypes", "readline", "libedit")):
        return False
    if rel.startswith("bin/"):
        if low.endswith(".exe"):
            return stem(name) in KEEP_BIN
        if low.endswith((".dll", ".manifest")):
            return True
        return stem(name) in KEEP_BIN  # macOS / Linux: программы без расширения
    if rel.startswith("lib/"):
        if low.endswith((".a", ".lib", ".pdb", ".exp")):
            return False
        if low.endswith((".dylib", ".dll", ".so")) or ".so." in low or ".dylib" in low:
            if name.startswith(("lib", "icu")) or not name.startswith(tuple("abcdefghijklmnopqrstuvwxyz")):
                return True  # общие библиотеки (libicu*, libssl…)
            return name.startswith(KEEP_MODULES)  # модули сервера
        return True
    return True  # share/*


def macho_deps(data: bytes) -> list[str]:
    """Имена LC_LOAD_DYLIB / LC_LOAD_WEAK_DYLIB / LC_REEXPORT_DYLIB тонкого или толстого Mach-O."""
    if len(data) < 8:
        return []
    magic = struct.unpack("<I", data[:4])[0]
    if magic in (0xBEBAFECA,):  # толстый: берём все срезы
        n = struct.unpack(">I", data[4:8])[0]
        out: list[str] = []
        for i in range(n):
            _, _, off, size, _ = struct.unpack(">IIIII", data[8 + i * 20 : 28 + i * 20])
            out += macho_deps(data[off : off + size])
        return out
    if magic not in (0xFEEDFACF, 0xFEEDFACE):
        return []
    is64 = magic == 0xFEEDFACF
    ncmds = struct.unpack("<I", data[16:20])[0]
    off = 32 if is64 else 28
    out = []
    for _ in range(ncmds):
        cmd, size = struct.unpack("<II", data[off : off + 8])
        if cmd in (0xC, 0x80000018, 0x8000001F, 0x80000023):
            name_off = struct.unpack("<I", data[off + 8 : off + 12])[0]
            raw = data[off + name_off : off + size]
            out.append(raw.split(b"\0", 1)[0].decode())
        off += size
    return out


def pe_deps(data: bytes) -> list[str]:
    """Имена DLL из таблицы импорта PE (включая отложенный импорт)."""
    if data[:2] != b"MZ":
        return []
    pe = struct.unpack("<I", data[0x3C:0x40])[0]
    if data[pe : pe + 4] != b"PE\0\0":
        return []
    nsec = struct.unpack("<H", data[pe + 6 : pe + 8])[0]
    opt_size = struct.unpack("<H", data[pe + 20 : pe + 22])[0]
    opt = pe + 24
    magic = struct.unpack("<H", data[opt : opt + 2])[0]
    dirs = opt + (112 if magic == 0x20B else 96)
    secs = opt + opt_size
    sections = []
    for i in range(nsec):
        s = secs + i * 40
        vsize, va, rsize, raw = struct.unpack("<IIII", data[s + 8 : s + 24])
        sections.append((va, max(vsize, rsize), raw))

    def at(rva: int) -> int:
        for va, size, raw in sections:
            if va <= rva < va + size:
                return raw + rva - va
        return -1

    def cstr(rva: int) -> str:
        o = at(rva)
        return data[o : data.index(b"\0", o)].decode() if o >= 0 else ""

    out = []
    for index, step, name_at in ((1, 20, 12), (13, 32, 4)):  # импорт, отложенный импорт
        rva = struct.unpack("<I", data[dirs + index * 8 : dirs + index * 8 + 4])[0]
        o = at(rva) if rva else -1
        while o >= 0:
            name_rva = struct.unpack("<I", data[o + name_at : o + name_at + 4])[0]
            if not name_rva:
                break
            out.append(cstr(name_rva))
            o += step
    return out


SYSTEM_PREFIXES = ("/usr/lib/", "/System/")
WINDOWS_SYSTEM = ("kernel32", "user32", "advapi32", "ws2_32", "shell32", "ole32", "oleaut32", "secur32", "crypt32",
                  "bcrypt", "wldap32", "msvcp", "vcruntime", "ucrtbase", "api-ms-", "ext-ms-", "ntdll", "gdi32",
                  "userenv", "rpcrt4", "shlwapi", "version", "dbghelp", "netapi32", "iphlpapi", "mswsock", "comdlg32",
                  "psapi", "sspicli", "normaliz", "winmm", "imm32", "setupapi", "comctl32", "concrt", "vcomp")


def check(members: dict[str, bytes]) -> list[str]:
    """Каждая оставшаяся программа и библиотека находит свои зависимости среди оставшихся или системных."""
    names = {basename(p).lower() for p in members}
    missing = []
    for path, data in members.items():
        for dep in macho_deps(data) + pe_deps(data):
            d = dep.lower()
            if d.startswith(SYSTEM_PREFIXES) or d.startswith(WINDOWS_SYSTEM):
                continue
            if basename(d) not in names:
                missing.append(f"{path}: {dep}")
    return missing


def is_shared(path: str) -> bool:
    low = basename(path).lower()
    return low.endswith((".dll", ".dylib", ".so")) or ".so." in low


def reachable(files: dict[str, bytes], top: str) -> dict[str, bytes]:
    """Общие библиотеки — только те, на которые ссылаются оставшиеся программы и модули сервера (и они сами)."""
    by_name = {basename(p).lower(): p for p in files}
    roots = [p for p in files if not is_shared(p) or basename(p).startswith(KEEP_MODULES)]
    seen: set[str] = set()
    stack = list(roots)
    while stack:
        p = stack.pop()
        if p in seen:
            continue
        seen.add(p)
        for dep in macho_deps(files[p]) + pe_deps(files[p]):
            q = by_name.get(basename(dep).lower())
            if q and q not in seen:
                stack.append(q)
    # ICU грузит данные сама (libicudata / icudt*), а pg_dump и pg_restore — libpq: оставляем явно.
    extra = ("libicudata", "icudt", "libpq")
    return {p: d for p, d in files.items() if p in seen or not is_shared(p) or basename(p).lower().startswith(extra)}


def main() -> int:
    # Консоль Windows по умолчанию не в UTF-8.
    sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    sys.stderr.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    archive = sys.argv[1]
    before = os.path.getsize(archive)
    with tarfile.open(archive, "r:gz") as src:
        items = src.getmembers()
        top = items[0].name.split("/", 1)[0]
        kept = [m for m in items if keep(m.name, top)]
        files = {m.name: src.extractfile(m).read() for m in kept if m.isfile() or m.islnk()}  # type: ignore[union-attr]
    # Жёсткие ссылки (часовые пояса, в том числе UTC) — обычными файлами: распаковка внутри программы
    # (postgresql_archive) их пропускает, и на macOS база отвечала «invalid value for parameter "TimeZone": "UTC"».
    for m in kept:
        if m.islnk():
            m.type, m.linkname, m.size = tarfile.REGTYPE, "", len(files[m.name])
    files = reachable(files, top)
    kept = [m for m in kept if not m.isfile() or m.name in files]
    missing = check(files)
    if missing:
        print("Не хватает зависимостей после урезания:", *missing, sep="\n  ", file=sys.stderr)
        return 1
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz", compresslevel=9) as dst:
        for m in kept:
            dst.addfile(m, io.BytesIO(files[m.name]) if m.isfile() else None)
    with open(archive, "wb") as f:
        f.write(buf.getvalue())
    after = os.path.getsize(archive)
    print(f"PostgreSQL: {len(items)} → {len(kept)} файлов, архив {before / 2**20:.1f} → {after / 2**20:.1f} МБ")
    return 0


if __name__ == "__main__":
    sys.exit(main())
