# Проба: свой значок у подписанного пакета .app
sw_vers
A=/Applications/Probe.app; mkdir -p $A/Contents/MacOS $A/Contents/Resources
cat > /tmp/m.c <<'C'
#include <stdio.h>
int main(){puts("alive");return 0;}
C
cc /tmp/m.c -o $A/Contents/MacOS/probe
cp /System/Applications/TextEdit.app/Contents/Resources/AppIcon.icns $A/Contents/Resources/icon.icns 2>/dev/null || ls /System/Applications/TextEdit.app/Contents/Resources | head
cat > $A/Contents/Info.plist <<'P'
<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>probe</string><key>CFBundleIdentifier</key><string>kz.probe.icon</string><key>CFBundleIconFile</key><string>icon</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>
P
codesign -s - --force --deep $A; codesign --verify --deep --strict -vv $A; echo "до: $?"
cat > /tmp/i.js <<'J'
ObjC.import("AppKit");
function hash(p){const i=$.NSWorkspace.sharedWorkspace.iconForFile(p);const d=i.TIFFRepresentation;return d.length+":"+d.hash}
function run(a){const p=a[0];const before=hash(p);let ok="-";
 if(a[1]==="set"){const img=$.NSImage.alloc.initWithContentsOfFile("/System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/AlertStopIcon.icns");ok=$.NSWorkspace.sharedWorkspace.setIconForFileOptions(img,p,0)}
 if(a[1]==="clear")ok=$.NSWorkspace.sharedWorkspace.setIconForFileOptions($(),p,0);
 return JSON.stringify({ok,before,after:hash(p)})}
J
osascript -l JavaScript /tmp/i.js $A set
ls -la@ $A; xattr -lr $A | head
codesign --verify -vv $A; echo "обычная проверка: $?"
codesign --verify --deep --strict -vv $A; echo "строгая: $?"
$A/Contents/MacOS/probe; open -W -a $A; echo "open: $?"
spctl -a -vv $A; echo "spctl $?"
osascript -l JavaScript /tmp/i.js $A clear
ls -la@ $A; codesign --verify --deep --strict -vv $A; echo "после снятия: $?"
# то же с программой со стороны, подписанной Developer ID
B=$(ls -d /Applications/*.app | grep -iv "xcode\|safari\|probe" | head -5); echo "$B"
C=$(echo "$B" | head -1); cp -R "$C" /tmp/Dev.app; codesign -dv /tmp/Dev.app 2>&1 | grep -i "team\|flags"; spctl -a -vv /tmp/Dev.app
osascript -l JavaScript /tmp/i.js /tmp/Dev.app set; codesign --verify --deep --strict -vv /tmp/Dev.app; echo "dev строгая $?"; codesign --verify -vv /tmp/Dev.app; echo "dev обычная $?"; spctl -a -vv /tmp/Dev.app; echo "dev spctl $?"
true
