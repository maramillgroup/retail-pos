#!/usr/bin/env bash
set -uo pipefail
mkdir -p notify
app=/Applications/retail-test.app
rm -rf "$app"; ditto "$(ls -d apps/desktop/src-tauri/target/debug/bundle/macos/*.app)" "$app"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$app"
cat > /tmp/tree.js <<'JS'
ObjC.import("CoreGraphics");
const se = Application("System Events");
const out = [];
for (const p of se.processes()) { try { if (/notif/i.test(p.name() + p.bundleIdentifier())) out.push(p.name() + " " + p.bundleIdentifier() + " окон " + p.windows().length); } catch (e) {} }
function move(x, y, click) {
  const post = (t) => $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent($(), t, $.CGPointMake(x, y), 0));
  post(5); delay(0.7);
  if (click) { post(1); delay(0.1); post(2); delay(0.7); }
}
let done = false;
const rects = [];
function walk(e, d) {
  if (d > 14 || done) return;
  const g = (f) => { try { return f(); } catch (x) { return ""; } };
  const role = g(() => e.role()), name = g(() => e.name()), title = g(() => e.title()), desc = g(() => e.description()), sub = g(() => e.subrole());
  const pos = g(() => e.position()), size = g(() => e.size());
  const acts = g(() => e.actions().map((a) => a.name() + "/" + a.description()));
  out.push(" ".repeat(d) + [role, sub, name, title, desc, pos, size, [].concat(acts || []).join("|")].join(";"));
  if (/ALERT|BANNER/i.test(sub + role) && pos) rects.push([pos[0] + size[0] / 2, pos[1] + size[1] / 2]);
  if (/^(Allow)$/.test(name) || /^(Allow)$/.test(title) || /^(Allow)$/.test(desc)) { rects.unshift([pos[0] + size[0] / 2, pos[1] + size[1] / 2, 1]); }
  try { for (const a of e.actions()) if (/Name:Allow|^Allow/.test(a.name()) || /^Allow/.test(a.description())) { a.perform(); out.push("НАЖАТО"); done = true; return; } } catch (x) {}
  let kids = []; try { kids = e.uiElements(); } catch (x) {}
  for (const k of kids) walk(k, d + 1);
}
function scan() {
  for (const n of ["NotificationCenter", "Notification Center", "UserNotificationCenter"]) {
    try { const p = se.processes.byName(n); const w = p.windows(); for (const x of w) walk(x, 0); } catch (x) { out.push(n + ": " + x); }
  }
}
scan();
if (!done && rects.length) { out.push("--- навели"); move(rects[0][0], rects[0][1], rects[0][2]); scan(); }
out.join("\n");
JS
echo "=== первый запуск"
open -n -a "$app" --env RETAIL_SELFTEST=notify --stderr "$PWD/notify/1.log" --stdout /dev/null
sleep 13
for i in 1 2 3; do echo "--- проход $i"; osascript -l JavaScript /tmp/tree.js 2>&1 | head -80; sleep 1; done
screencapture -x -t jpg notify/1.jpg; sips -Z 900 -s formatOptions 40 notify/1.jpg >/dev/null
echo "СНИМОК"; base64 -i notify/1.jpg | tr -d '\n' | fold -w 900 | sed 's/^/IMG1:/'; echo
sleep 15
screencapture -x -t jpg notify/2.jpg; sips -Z 900 -s formatOptions 40 notify/2.jpg >/dev/null
base64 -i notify/2.jpg | tr -d '\n' | fold -w 900 | sed 's/^/IMG2:/'; echo
pkill -f retail-test.app/Contents/MacOS; sleep 2; cat notify/1.log
log show --last 2m --style compact --predicate '(process == "usernoted" OR process == "retail-desktop") AND eventMessage CONTAINS "maramill"' 2>/dev/null | cut -c1-300 | tail -40
exit 0
