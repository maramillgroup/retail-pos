// Разбор PDF печати (workflow «Печать и файлы на macOS»): для каждой страницы — размер в мм, текст, доля
// закрашенного и рамка содержимого (где на странице есть хоть что-то не белое), плюс снимок страницы PNG.
// pdfcheck <файл.pdf> <папка снимков> — печатает JSON.
import AppKit
import Foundation
import PDFKit

let args = CommandLine.arguments
guard args.count > 2, let doc = PDFDocument(url: URL(fileURLWithPath: args[1])) else {
    print("{\"error\": \"PDF не открывается\"}")
    exit(1)
}
let out = args[2]
let base = URL(fileURLWithPath: args[1]).deletingPathExtension().lastPathComponent
let mm = 25.4 / 72
var pages: [[String: Any]] = []
for i in 0..<doc.pageCount {
    guard let page = doc.page(at: i) else { continue }
    let box = page.bounds(for: .mediaBox)
    // Снимок 8 точек на мм (203 dpi, как у термопринтера этикеток).
    let scale = 8 / (72 / 25.4)
    let w = Int(box.width * scale), h = Int(box.height * scale)
    var info: [String: Any] = [
        "page": i + 1,
        "width_mm": (box.width * mm * 10).rounded() / 10,
        "height_mm": (box.height * mm * 10).rounded() / 10,
        "text": page.string ?? "",
    ]
    if let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: w, pixelsHigh: h, bitsPerSample: 8, samplesPerPixel: 4,
                                  hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
       let ctx = NSGraphicsContext(bitmapImageRep: rep) {
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = ctx
        NSColor.white.setFill()
        NSRect(x: 0, y: 0, width: w, height: h).fill()
        ctx.cgContext.scaleBy(x: scale, y: scale)
        page.draw(with: .mediaBox, to: ctx.cgContext)
        NSGraphicsContext.restoreGraphicsState()
        var ink = 0, minX = w, minY = h, maxX = -1, maxY = -1
        let px = rep.bitmapData!, row = rep.bytesPerRow, step = rep.bitsPerPixel / 8
        for y in 0..<h {
            for x in 0..<w {
                let o = y * row + x * step
                if Int(px[o]) + Int(px[o + 1]) + Int(px[o + 2]) < 690 {
                    ink += 1
                    minX = min(minX, x); maxX = max(maxX, x); minY = min(minY, y); maxY = max(maxY, y)
                }
            }
        }
        info["ink"] = Double(ink) / Double(max(1, w * h))
        if maxX >= 0 {
            // Поля от содержимого до края страницы, мм (снимок — 8 точек на мм).
            info["margin_mm"] = ["left": Double(minX) / 8, "right": Double(w - 1 - maxX) / 8, "top": Double(minY) / 8, "bottom": Double(h - 1 - maxY) / 8]
        }
        if let png = rep.representation(using: .png, properties: [:]) {
            try? png.write(to: URL(fileURLWithPath: "\(out)/\(base)-\(i + 1).png"))
        }
    }
    pages.append(info)
}
let json = try JSONSerialization.data(withJSONObject: ["file": args[1], "pages": pages], options: [.prettyPrinted])
print(String(data: json, encoding: .utf8) ?? "{}")
