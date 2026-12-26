#!/usr/bin/env bash
set -uo pipefail
mkdir -p notify
src="$(ls -d apps/desktop/src-tauri/target/debug/bundle/macos/*.app)"
rm -rf /Applications/retail-test.app; ditto "$src" /Applications/retail-test.app
app=/Applications/retail-test.app
codesign -dv "$app" 2>&1 | grep -E 'Signature|Identifier'
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$app"
sw_vers
dump() { osascript -e 'tell application "System Events" to tell process "NotificationCenter" to get entire contents of windows' 2>&1 | head -c 3000; echo; }
allow() {
cat > /tmp/allow.js <<'JS'
const se = Application("System Events");
const p = se.processes.byName("NotificationCenter");
const out = [];
function walk(e, d) {
  if (d > 12) return;
  let role = "", name = "", desc = "", acts = [];
  try { role = e.role(); } catch (x) {}
  try { name = e.name(); } catch (x) {}
  try { desc = e.description(); } catch (x) {}
  try { acts = e.actions().map((a) => a.name() + "/" + a.description()); } catch (x) {}
  out.push(" ".repeat(d) + [role, name, desc, acts.join("|")].join(" ; "));
  try { for (const a of e.actions()) if (/Allow|Разрешить/.test(a.name() + a.description()) && !/Don/.test(a.name() + a.description())) { a.perform(); out.push("НАЖАТО"); } } catch (x) { out.push("" + x); }
  let kids = [];
  try { kids = e.uiElements(); } catch (x) {}
  for (const k of kids) walk(k, d + 1);
}
try { for (const w of p.windows()) walk(w, 0); } catch (x) { out.push("" + x); }
out.join("\n");
JS
osascript -l JavaScript /tmp/allow.js 2>&1
}
run() { # имя, секунд, env...
  name=$1; secs=$2; shift 2
  echo "=== $name"
  args=(--env RETAIL_SELFTEST=notify); for e in "$@"; do args+=(--env "$e"); done
  open -n -a "$app" "${args[@]}" --stderr "$PWD/notify/$name.log" --stdout /dev/null
  sleep 14; screencapture -x "notify/$name-1.png"
  if [ "${ALLOW:-}" ]; then allow | tee "notify/$name-tree.txt"; sleep 1; screencapture -x "notify/$name-allow.png"; fi
  sleep 14; screencapture -x "notify/$name-2.png"
  sleep $secs
  pkill -f retail-test.app/Contents/MacOS; sleep 2
  cat "notify/$name.log"
}
ALLOW=1 run new-first 5
run new 60
run old-pure 5 RETAIL_NOTIFY_OLD=pure
run old-checked 5 RETAIL_NOTIFY_OLD=1
log show --last 6m --style compact --predicate '(process == "usernoted" OR process == "NotificationCenter" OR process == "retail-desktop") AND (eventMessage CONTAINS "maramill" OR eventMessage CONTAINS[c] "NSUserNotification")' 2>/dev/null | cut -c1-400 | head -150
exit 0
