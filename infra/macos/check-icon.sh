#!/usr/bin/env bash
# Значок программы — логотип магазина (ADR-0089, п. 8) на машине macOS: check-icon.sh <пакет .app>. Только для CI.
# Программа меняет значок своего пакета (Finder, Dock, «Программы»), подпись остаётся верной, второй запуск ничего не
# меняет, после снятия возвращается общий. Затем — уведомления у пакета со своим значком (check-notify.sh).
set -euo pipefail
src="${1:?путь к .app}"
here="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"
app=/Applications/retail-icon.app
rm -rf "$app"
ditto "$src" "$app"
trap 'pkill -f "$app/Contents/MacOS" || true; rm -rf "$app"' EXIT
cat > "$work/look.js" <<'JS'
ObjC.import("AppKit");
// Цвет середины значка, каким его видит система.
function run([path]) {
  const icon = $.NSWorkspace.sharedWorkspace.iconForFile(path);
  icon.setSize({ width: 128, height: 128 });
  const c = $.NSBitmapImageRep.imageRepWithData(icon.TIFFRepresentation);
  const p = c.colorAtXY(c.pixelsWide / 2, c.pixelsHigh / 4).colorUsingColorSpace($.NSColorSpace.sRGBColorSpace);
  return [p.redComponent, p.greenComponent, p.blueComponent].map((v) => Math.round(v * 255)).join(" ");
}
JS
look() { osascript -l JavaScript "$work/look.js" "$app"; }
start() {
  open -n -a "$app" --env RETAIL_SELFTEST="$1" --stderr "$work/$2.log" --stdout /dev/null
  for _ in $(seq 1 60); do grep -q "значок: " "$work/$2.log" 2>/dev/null && break; sleep 0.5; done
  sleep 2
  pkill -f "$app/Contents/MacOS" || true
  sleep 2
  cat "$work/$2.log"
}
signed() { codesign --verify --deep -vv "$app" || { echo "НЕТ: подпись $1"; exit 1; }; codesign --verify --deep --strict -vv "$app" || echo "строгая проверка подписи $1: не проходит"; }

before="$(look)"
signed "до смены значка"
# Скачанная и уже разрешённая владельцем программа: отметка о загрузке остаётся, запуск не должен сорваться.
xattr -w com.apple.quarantine "01c3;$(printf %x "$(date +%s)");Safari;" "$app"
start icon set
grep -q "значок: готово" "$work/set.log" || { echo "НЕТ: скачанная программа не открылась до смены значка"; exit 1; }
after="$(look)"
echo "значок: было $before, стало $after"
[ "$before" != "$after" ] || { echo "НЕТ: значок пакета не изменился"; exit 1; }
grep -q "bundle icon: true" "$work/set.log" || { echo "НЕТ: macOS не дала сменить значок"; exit 1; }
signed "со своим значком"
start icon again
grep -q "значок: готово" "$work/again.log" || { echo "НЕТ: программа со своим значком не открылась"; exit 1; }
xattr -p com.apple.quarantine "$app" || echo "отметки о загрузке уже нет"
if grep -q "bundle icon" "$work/again.log"; then echo "НЕТ: второй запуск снова меняет пакет"; exit 1; fi
"$here/check-notify.sh" "$app"
start icon-clear clear
[ "$(look)" = "$before" ] || { echo "НЕТ: общий значок не вернулся"; exit 1; }
signed "после снятия"
echo "Значок пакета меняется и возвращается, подпись и уведомления работают"
