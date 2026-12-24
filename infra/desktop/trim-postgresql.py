#!/usr/bin/env python3
"""Урезает архив PostgreSQL для сервера на ПК (ADR-0047 п. 5, ADR-0044 п. 1).

Остаётся: сервер `postgres`, `initdb`, `pg_ctl`, `pg_dump`, `pg_restore`, библиотеки, от которых они зависят, модули
plpgsql и словари поиска (их грузит initdb), расширение pg_trgm (поиск товаров), ICU для ru / kk, данные `share` (часовые пояса, словари, шаблоны initdb),
лицензии. Убирается: JIT (LLVM и биткод), Python, заголовки, pgxs, документация, переводы, прочие программы и
расширения. После урезания проверяется, что каждая оставшаяся программа и библиотека ссылается только на то, что
осталось (Mach-O и PE разбираются здесь же, без сторонних пакетов).

Windows (ADR-0074): рядом с программами PostgreSQL кладутся файлы Visual C++ Runtime, на которые они ссылаются, — из
распространяемого набора Visual Studio (`VC/Redist/MSVC`), без изменений, не старше набора, которым собрана PostgreSQL.
Системная Runtime не в счёт: на компьютере магазина она может быть старой (сбой 0xC0000005 в initdb) или её нет вовсе.

Запуск:
  trim-postgresql.py <архив.tar.gz>        — архив перезаписывается на месте; печатает размеры до и после;
  trim-postgresql.py --static <файл.exe>…  — проверить, что программам внешняя Runtime не нужна.
"""

from __future__ import annotations

import glob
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
             "share/doc/", "share/man/", "share/locale/", "share/extension/",
             # Python в архиве не остаётся; в описи зависимостей Runtime записана как системная — это уже не так.
             "dependency-notices/python")
DROP_FILES = {"runtime-dependencies.json"}
# Visual C++ Runtime: берётся только из распространяемого набора Visual Studio.
RUNTIME = ("msvcp140", "vcruntime140", "concrt140", "vcomp140")


def basename(p: str) -> str:
    return p.rsplit("/", 1)[-1]


def stem(name: str) -> str:
    for ext in (".exe", ".dll", ".dylib", ".so"):
        if name.endswith(ext):
            return name[: -len(ext)]
    return name


def keep(path: str, top: str) -> bool:
    rel = path[len(top) + 1 :] if path.startswith(top + "/") else path
    if rel in DROP_FILES or rel.startswith("dependency-notices/python"):
        return False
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


def linker(data: bytes) -> tuple[int, int]:
    """Версия набора инструментов, которым собран файл PE («14.51»)."""
    pe = struct.unpack("<I", data[0x3C:0x40])[0]
    return data[pe + 26], data[pe + 27]


def file_version(data: bytes) -> tuple[int, int, int, int]:
    """Версия файла из VS_FIXEDFILEINFO."""
    at = data.find(struct.pack("<II", 0xFEEF04BD, 0x00010000))
    if at < 0:
        return (0, 0, 0, 0)
    ms, ls = struct.unpack("<II", data[at + 8 : at + 16])
    return ms >> 16, ms & 0xFFFF, ls >> 16, ls & 0xFFFF


def is_runtime(name: str) -> bool:
    return name.lower().startswith(RUNTIME)


def redist() -> tuple[tuple[int, int, int, int], str]:
    """Самый новый распространяемый набор Visual C++ Runtime x64 на машине сборки (REDIST list Visual Studio)."""
    roots = {os.environ.get(k, "") for k in ("ProgramFiles", "ProgramFiles(x86)", "ProgramW6432")} - {""}
    found = []
    for root in roots:
        for d in glob.glob(os.path.join(root, "Microsoft Visual Studio", "*", "*", "VC", "Redist", "MSVC", "*", "x64",
                                        "Microsoft.VC*.CRT")):
            with open(os.path.join(d, "vcruntime140.dll"), "rb") as f:
                found.append((file_version(f.read()), d))
    return max(found, default=((0, 0, 0, 0), ""))


def with_runtime(files: dict[str, bytes], top: str) -> dict[str, bytes]:
    """Файлы Runtime, на которые ссылаются оставшиеся программы и библиотеки (и сами эти файлы), — в `bin/`."""
    own = {p: d for p, d in files.items() if not is_runtime(basename(p))}
    need = {dep.lower() for d in own.values() for dep in pe_deps(d) if is_runtime(dep)}
    if not need:
        return own
    version, folder = redist()
    built = max(linker(d) for d in own.values() if pe_deps(d))
    text = ".".join(map(str, version))
    if version[:2] < built:
        raise SystemExit(f"Visual C++ Runtime {text} старше набора, которым собрана PostgreSQL: {built[0]}.{built[1]}")
    out: dict[str, bytes] = {}
    while need:
        name = need.pop()
        with open(os.path.join(folder, name), "rb") as f:
            data = f.read()
        out[f"{top}/bin/{name}"] = data
        need |= {d.lower() for d in pe_deps(data) if is_runtime(d) and f"{top}/bin/{d.lower()}" not in out}
    names = ", ".join(sorted(map(basename, out)))
    out[f"{top}/dependency-notices/visual-cpp-runtime.txt"] = (
        f"Microsoft Visual C++ Runtime {text}: {names}.\n"
        "(c) Microsoft Corporation. Unmodified files from the Visual Studio redistributable folder (VC/Redist/MSVC),\n"
        "distributed with this program under the Visual Studio license terms (REDIST list).\n"
    ).encode()
    print(f"Visual C++ Runtime {text} (PostgreSQL собрана {built[0]}.{built[1]}): {names}")
    return own | out


def static(paths: list[str]) -> int:
    """Программам внешняя Runtime не нужна: они собраны с ней внутри (`crt-static`)."""
    bad = 0
    for p in paths:
        with open(p, "rb") as f:
            deps = pe_deps(f.read())
        ext = [d for d in deps if is_runtime(d) or d.lower().startswith("api-ms-win-crt")]
        if not deps or ext:
            print(f"{p}: нужна внешняя Runtime {ext}" if deps else f"{p}: не программа Windows", file=sys.stderr)
            bad = 1
        else:
            print(f"{p}: внешняя Runtime не нужна")
    return bad


SYSTEM_PREFIXES = ("/usr/lib/", "/System/")
WINDOWS_SYSTEM = ("kernel32", "user32", "advapi32", "ws2_32", "shell32", "ole32", "oleaut32", "secur32", "crypt32",
                  "bcrypt", "wldap32", "ucrtbase", "api-ms-", "ext-ms-", "ntdll", "gdi32",
                  "userenv", "rpcrt4", "shlwapi", "version", "dbghelp", "netapi32", "iphlpapi", "mswsock", "comdlg32",
                  "psapi", "sspicli", "normaliz", "winmm", "imm32", "setupapi", "comctl32")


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
    if sys.argv[1] == "--static":
        return static(sys.argv[2:])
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
    files = with_runtime(reachable(files, top), top)
    kept = [m for m in kept if not m.isfile() or m.name in files]
    for name in sorted(files.keys() - {m.name for m in kept}):
        kept.append(tarfile.TarInfo(name))
        kept[-1].mode = 0o755
    for m in kept:
        if m.isfile():
            m.size = len(files[m.name])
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
