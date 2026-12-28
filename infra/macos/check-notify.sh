#!/usr/bin/env bash
# Системные уведомления на машине macOS (замечание 826): check-notify.sh <пакет .app>. Только для CI: на своём Mac
# заменит разрешение программы на уведомления. Программа (RETAIL_SELFTEST=notify) сворачивает окно и показывает два
# уведомления; скрипт, как сотрудник, нажимает «Allow» на вопросе системы и само уведомление. Затем (notify-behind,
# замечание 1202) окно остаётся открытым, а поверх открывается другая программа.
set -euo pipefail
src="${1:?путь к .app}"
work="$(mktemp -d)"
app=/Applications/retail-notify.app
rm -rf "$app"
ditto "$src" "$app"
trap 'pkill -f "$app/Contents/MacOS" || true; rm -rf "$app"' EXIT

# На машинах GitHub Центр уведомлений выключен: без него нет ни вопроса о разрешении, ни баннеров.
launchctl enable "gui/$UID/com.apple.notificationcenterui.agent"
launchctl bootstrap "gui/$UID" /System/Library/LaunchAgents/com.apple.notificationcenterui.plist || true
for _ in $(seq 1 20); do pgrep -x NotificationCenter >/dev/null && break; sleep 0.5; done
pgrep -x NotificationCenter >/dev/null || { echo "Центр уведомлений не запустился"; exit 1; }

cat > "$work/press.js" <<'JS'
// Нажимает «Allow» и уведомление «Проверка 2»; печатает, что нажато.
const center = Application("System Events").processes.byName("NotificationCenter");
const get = (f, none) => { try { return f(); } catch { return none; } };
function walk(e, depth) {
  if (depth > 9) return null;
  if (/NotificationCenter(Alert|Banner)/.test(get(() => e.subrole(), ""))) {
    const allow = get(() => e.actions(), []).find((a) => /^Name:Allow/.test(a.name()));
    if (allow) return allow.perform(), "разрешили";
    if (get(() => e.uiElements(), []).some((t) => get(() => t.name(), "") === "Проверка 2" || get(() => t.value(), "") === "Проверка 2"))
      return e.actions.byName("AXPress").perform(), "нажали на баннер";
    return null;
  }
  for (const k of get(() => e.uiElements(), [])) { const r = walk(k, depth + 1); if (r) return r; }
  return null;
}
let done = "";
for (const w of get(() => center.windows(), [])) done = done || walk(w, 0) || "";
done;
JS

log="$work/app.log"
open -n -a "$app" --env RETAIL_SELFTEST=notify --stderr "$log" --stdout /dev/null
pressed=""
for _ in $(seq 1 60); do
  r="$(osascript -l JavaScript "$work/press.js" 2>&1 || true)"
  [ -z "$r" ] || { echo "$r"; pressed="$pressed $r"; }
  case "$pressed" in *"нажали на баннер"*) break ;; esac
  sleep 0.5
done
sleep 12
cat "$log"

fail=0
need() { grep -q "$1" "$log" || { echo "НЕТ: $2"; fail=1; }; }
case "$pressed" in *"нажали на баннер"*) ;; *) echo "НЕТ: баннер на экране"; fail=1 ;; esac
need 'показ 1: shown' 'уведомление, пришедшее до ответа на вопрос системы, показано'
need 'показ 2: shown' 'второе уведомление показано'
need 'в центре уведомлений: [1-9]' 'уведомления лежат в Центре уведомлений'
need 'окно: hidden' 'окно свёрнуто'
need 'окно: visible' 'нажатие на уведомление вернуло окно'
# Таймер в свёрнутом окне: больше 5 с перерыва — опрос уведомлений тоже отстаёт.
gap="$(sed -n 's/.*перерыв \([0-9]*\) мс.*/\1/p' "$log" | sort -n | tail -1)"
[ "${gap:-99999}" -le 5000 ] || { echo "НЕТ: таймер в свёрнутом окне стоял ${gap:-?} мс"; fail=1; }
if [ "$fail" -ne 0 ]; then
  log show --last 2m --style compact --predicate 'process == "usernoted" AND eventMessage CONTAINS "maramill"' | cut -c1-300 | tail -40
  exit 1
fi
echo "Уведомления из свёрнутого окна показаны, нажатие возвращает окно"

pkill -f "$app/Contents/MacOS" || true
sleep 3
log="$work/behind.log"
open -n -a "$app" --env RETAIL_SELFTEST=notify-behind --stderr "$log" --stdout /dev/null
wait_for() { for _ in $(seq 1 60); do grep -q "$1" "$log" 2>/dev/null && return 0; sleep 0.5; done; cat "$log"; echo "НЕТ: $2"; exit 1; }
wait_for 'за окном: window_open' 'работают в программе — система уведомление не показывает'
open -a TextEdit
wait_for 'впереди, уведомление показано' 'работают в другой программе — система уведомление показывает'
cat "$log"
echo "Окно закрыто другой программой: уведомление показано"
