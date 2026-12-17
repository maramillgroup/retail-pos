// Настоящие события мыши macOS (CGEvent) для проверки перетаскивания в окне программы на машине Actions.
// mouse bounds <процесс> — рамка окна на экране; mouse click x y; mouse drag x1 y1 x2 y2 (плавно, 40 шагов);
// mouse save-loop <pid> <секунд> — пока идёт проверка, находит в окнах программы кнопку «Save» окна сохранения
// (специальные возможности macOS, AX) и нажимает её мышью.
import ApplicationServices
import CoreGraphics
import Foundation

let a = CommandLine.arguments
func post(_ t: CGEventType, _ p: CGPoint) {
    CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap)
}
func pt(_ i: Int) -> CGPoint { CGPoint(x: Double(a[i]) ?? 0, y: Double(a[i + 1]) ?? 0) }

switch a.count > 1 ? a[1] : "" {
case "bounds":
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
    for w in list where (w[kCGWindowOwnerName as String] as? String ?? "").contains(a[2]) && (w[kCGWindowLayer as String] as? Int) == 0 {
        if let b = w[kCGWindowBounds as String] as? [String: Any] {
            print(b["X"] ?? 0, b["Y"] ?? 0, b["Width"] ?? 0, b["Height"] ?? 0)
            exit(0)
        }
    }
    exit(1)
case "click":
    let p = pt(2)
    post(.mouseMoved, p); usleep(300_000)
    post(.leftMouseDown, p); usleep(120_000)
    post(.leftMouseUp, p)
case "drag":
    let p = pt(2), q = pt(4)
    post(.mouseMoved, p); usleep(400_000)
    post(.leftMouseDown, p); usleep(400_000)
    for i in 1...40 {
        let t = Double(i) / 40
        post(.leftMouseDragged, CGPoint(x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t)); usleep(35_000)
    }
    usleep(500_000)
    post(.leftMouseUp, q)
case "save-loop":
    let pid = pid_t(a[2]) ?? 0, until = Date().addingTimeInterval(Double(a[3]) ?? 120)
    print("специальные возможности (AX) разрешены: \(AXIsProcessTrusted())"); fflush(stdout)
    let app = AXUIElementCreateApplication(pid)
    func attr(_ e: AXUIElement, _ k: String) -> CFTypeRef? {
        var v: CFTypeRef?
        return AXUIElementCopyAttributeValue(e, k as CFString, &v) == .success ? v : nil
    }
    func find(_ e: AXUIElement, _ depth: Int) -> AXUIElement? {
        if depth > 12 { return nil }
        if (attr(e, kAXRoleAttribute) as? String) == kAXButtonRole, let t = attr(e, kAXTitleAttribute) as? String, ["Save", "Сохранить"].contains(t) {
            return e
        }
        for k in (attr(e, kAXChildrenAttribute) as? [AXUIElement]) ?? [] {
            if let f = find(k, depth + 1) { return f }
        }
        return nil
    }
    var pressed = 0
    while Date() < until {
        if let b = find(app, 0), let pv = attr(b, kAXPositionAttribute), let sv = attr(b, kAXSizeAttribute) {
            var o = CGPoint.zero, z = CGSize.zero
            AXValueGetValue(pv as! AXValue, .cgPoint, &o)
            AXValueGetValue(sv as! AXValue, .cgSize, &z)
            usleep(1_500_000) // окно сохранения видно на записи до нажатия
            let p = CGPoint(x: o.x + z.width / 2, y: o.y + z.height / 2)
            post(.mouseMoved, p); usleep(400_000)
            post(.leftMouseDown, p); usleep(120_000)
            post(.leftMouseUp, p)
            pressed += 1
            print("нажата «Save» (\(pressed)) в точке \(Int(p.x)),\(Int(p.y))"); fflush(stdout)
            usleep(3_000_000)
        }
        usleep(500_000)
    }
default:
    exit(2)
}
