// Окно приложения ПК. Интерфейс — apps/desktop/ui (TypeScript + React, ADR-0003);
// логика учёта в окне не выполняется: всё через API сервера (В0), офлайн-касса — с вехи В2.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{AppHandle, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

/// Бумага печати, мм (из интерфейса: `PrintPaper`, ui-kit/src/native.ts): размер листа и поля — сверху, справа,
/// снизу, слева.
#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
struct Paper {
    width_mm: f64,
    height_mm: f64,
    margins_mm: [f64; 4],
}

/// Печать окна средствами системы. macOS: `window.print()` из страницы окно печати не открывает, а печать системы
/// не видит `@page` из CSS и печатает на бумаге по умолчанию (Letter) — поэтому размер листа и поля задаются ей явно
/// (`paper`). Windows (WebView2) берёт размер из `@page`.
/// Самопроверка на машине сборки: при `RETAIL_PRINT_TO_PDF=<папка>` печать на macOS уходит без окна в PDF-файлы
/// `print-1.pdf`, `print-2.pdf`… — тем же путём печати системы, что и на принтер.
#[tauri::command]
fn print_page(window: WebviewWindow, paper: Option<Paper>) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        mac::print(&window, paper, std::env::var("RETAIL_PRINT_TO_PDF").ok())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = paper;
        window.print().map_err(|e| e.to_string())
    }
}

/// Строка в журнал самопроверки (stderr); без `RETAIL_SELFTEST` ничего не делает.
#[tauri::command]
fn selftest_log(msg: String) {
    if std::env::var("RETAIL_SELFTEST").is_ok() {
        eprintln!("[самопроверка] {msg}");
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use objc2_app_kit::{NSPaperOrientation, NSPrintInfo, NSPrintJobSavingURL, NSPrintSaveJob};
    use objc2_foundation::{NSSize, NSString, NSURL};
    use objc2_web_kit::WKWebView;
    use tauri::WebviewWindow;

    use super::Paper;

    static PRINTED: AtomicUsize = AtomicUsize::new(0);

    /// Печать содержимого окна через NSPrintOperation (как wry `print`), но с бумагой и полями из `paper`.
    /// `pdf` — папка: без окна печати, в файл `print-N.pdf`.
    pub fn print(window: &WebviewWindow, paper: Option<Paper>, pdf: Option<String>) -> Result<(), String> {
        let file = pdf.map(|dir| format!("{dir}/print-{}.pdf", PRINTED.fetch_add(1, Ordering::SeqCst) + 1));
        window
            .with_webview(move |wv| {
                // SAFETY: на macOS `inner()` — указатель на WKWebView окна; замыкание выполняется в главном потоке.
                unsafe {
                    let view: &WKWebView = &*(wv.inner() as *const WKWebView);
                    let info = NSPrintInfo::sharedPrintInfo();
                    let pt = |mm: f64| mm * 72.0 / 25.4;
                    let [top, right, bottom, left] = paper.map_or([0.0; 4], |p| p.margins_mm);
                    if let Some(p) = paper {
                        info.setPaperSize(NSSize::new(pt(p.width_mm), pt(p.height_mm)));
                        info.setOrientation(if p.width_mm > p.height_mm {
                            NSPaperOrientation::Landscape
                        } else {
                            NSPaperOrientation::Portrait
                        });
                    }
                    info.setTopMargin(pt(top));
                    info.setRightMargin(pt(right));
                    info.setBottomMargin(pt(bottom));
                    info.setLeftMargin(pt(left));
                    info.setHorizontallyCentered(false);
                    info.setVerticallyCentered(false);
                    if let Some(path) = &file {
                        info.setJobDisposition(NSPrintSaveJob);
                        let url = NSURL::fileURLWithPath(&NSString::from_str(path));
                        info.dictionary()
                            .setObject_forKey(&url, objc2::runtime::ProtocolObject::from_ref(NSPrintJobSavingURL));
                    }
                    let op = view.printOperationWithPrintInfo(&info);
                    op.setShowsPrintPanel(file.is_none());
                    op.setShowsProgressPanel(file.is_none());
                    op.setCanSpawnSeparateThread(true);
                    if let Some(w) = view.window() {
                        op.runOperationModalForWindow_delegate_didRunSelector_contextInfo(
                            &w,
                            None,
                            None,
                            std::ptr::null_mut(),
                        );
                    }
                }
            })
            .map_err(|e| e.to_string())
    }
}

/// «Сохранить как»: окно системы и запись файла (шаблон Excel, выгрузки). В WKWebView ссылка `blob:` с `download`
/// файл не сохраняет. Возвращает `false`, если сохранение отменили.
#[tauri::command]
async fn save_file(app: AppHandle, name: String, data: Vec<u8>) -> Result<bool, String> {
    let Some(path) = app.dialog().file().set_file_name(&name).blocking_save_file() else {
        return Ok(false);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, data).map_err(|e| e.to_string())?;
    Ok(true)
}

/// Самопроверка на машине сборки (workflow «Приложение на macOS»): `RETAIL_SELFTEST=<случай>` — после загрузки окно
/// само вызывает печать или сохранение, видеозапись экрана показывает, открылось ли окно системы. Без переменной
/// не делает ничего.
fn selftest_script() -> Option<String> {
    let case = std::env::var("RETAIL_SELFTEST").ok()?;
    let case: String = case
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .collect();
    // Сценарий продавца в окне программы (workflow «Печать и файлы на macOS»): вход, этикетки, шаблон, «Поделиться».
    if case == "flow" {
        let arg = |k: &str| serde_json::to_string(&std::env::var(k).unwrap_or_default()).unwrap_or_default();
        return Some(
            include_str!("selftest_flow.js")
                .replace("__EMAIL__", &arg("RETAIL_SELFTEST_EMAIL"))
                .replace("__PASSWORD__", &arg("RETAIL_SELFTEST_PASSWORD"))
                .replace("__PIN__", &arg("RETAIL_SELFTEST_PIN")),
        );
    }
    Some(format!(
        r#"if (window.top === window) window.addEventListener("load", () => {{
  const note = document.createElement("div");
  note.textContent = "Самопроверка: {case}";
  note.style.cssText = "position:fixed;left:0;right:0;top:0;z-index:99999;padding:12px;background:#b00020;color:#fff;font:bold 20px sans-serif";
  document.body.appendChild(note);
  setTimeout(() => {{
    const t = window.__TAURI_INTERNALS__;
    if ("{case}" === "print-js") window.print();
    if ("{case}" === "print-native") t.invoke("print_page");
    if ("{case}" === "save-blob") {{
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([new Uint8Array([1, 2, 3])], {{ type: "application/octet-stream" }}));
      a.download = "проверка.xlsx";
      document.body.appendChild(a);
      a.click();
    }}
    if ("{case}" === "save-native") t.invoke("save_file", {{ name: "проверка.xlsx", data: [1, 2, 3] }});
  }}, 3000);
}});"#
    ))
}

/// Окно целиком за пределами экранов (система вернула положение с отключённого монитора или другого рабочего
/// стола) или видно меньше его половины — ставится по центру основного экрана.
fn keep_on_screen(window: &WebviewWindow) {
    let (Ok(pos), Ok(size), Ok(monitors)) = (
        window.outer_position(),
        window.outer_size(),
        window.available_monitors(),
    ) else {
        return;
    };
    let area = f64::from(size.width) * f64::from(size.height);
    let visible: f64 = monitors
        .iter()
        .map(|m| {
            let (mp, ms) = (m.position(), m.size());
            let w = (pos.x + size.width as i32).min(mp.x + ms.width as i32) - pos.x.max(mp.x);
            let h = (pos.y + size.height as i32).min(mp.y + ms.height as i32) - pos.y.max(mp.y);
            f64::from(w.max(0)) * f64::from(h.max(0))
        })
        .sum();
    if area > 0.0 && visible < area / 2.0 {
        let _ = window.center();
    }
}

fn main() {
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![print_page, save_file, selftest_log])
        .setup(|app| {
            // Главное окно — по его настройкам из tauri.conf.json (там create: false), чтобы подключить самопроверку.
            if let Some(config) = app.config().app.windows.first() {
                let mut builder = WebviewWindowBuilder::from_config(app.handle(), config)?;
                if let Some(script) = selftest_script() {
                    builder = builder.initialization_script(&script);
                }
                let window = builder.build()?;
                keep_on_screen(&window);
            }
            Ok(())
        })
        .run(tauri::generate_context!());
    if let Err(e) = result {
        eprintln!("не удалось запустить приложение: {e}");
        std::process::exit(1);
    }
}
