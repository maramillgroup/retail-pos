// Окно приложения ПК. Интерфейс — apps/desktop/ui (TypeScript + React, ADR-0003);
// логика учёта в окне не выполняется: всё через API сервера (В0), офлайн-касса — с вехи В2.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{AppHandle, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

/// Печать окна средствами системы: в WKWebView (macOS) `window.print()` из страницы окно печати не открывает.
/// Самопроверка на машине сборки: при `RETAIL_PRINT_TO_PDF=<папка>` печать на macOS уходит без окна в PDF-файлы
/// `print-1.pdf`, `print-2.pdf`… — тем же путём печати системы, что и на принтер.
#[tauri::command]
fn print_page(window: WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    if let Ok(dir) = std::env::var("RETAIL_PRINT_TO_PDF") {
        return mac::print(&window, Some(dir));
    }
    window.print().map_err(|e| e.to_string())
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

    use objc2_app_kit::{NSPrintInfo, NSPrintJobSavingURL, NSPrintSaveJob};
    use objc2_foundation::{NSString, NSURL};
    use objc2_web_kit::WKWebView;
    use tauri::WebviewWindow;

    static PRINTED: AtomicUsize = AtomicUsize::new(0);

    /// Печать содержимого окна через NSPrintOperation, как в wry (`print`): общие настройки бумаги системы, поля 0.
    /// `pdf` — папка: без окна печати, в файл `print-N.pdf`.
    pub fn print(window: &WebviewWindow, pdf: Option<String>) -> Result<(), String> {
        let file = pdf.map(|dir| format!("{dir}/print-{}.pdf", PRINTED.fetch_add(1, Ordering::SeqCst) + 1));
        window
            .with_webview(move |wv| {
                // SAFETY: на macOS `inner()` — указатель на WKWebView окна; замыкание выполняется в главном потоке.
                unsafe {
                    let view: &WKWebView = &*(wv.inner() as *const WKWebView);
                    let info = NSPrintInfo::sharedPrintInfo();
                    info.setTopMargin(0.0);
                    info.setRightMargin(0.0);
                    info.setBottomMargin(0.0);
                    info.setLeftMargin(0.0);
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
                builder.build()?;
            }
            Ok(())
        })
        .run(tauri::generate_context!());
    if let Err(e) = result {
        eprintln!("не удалось запустить приложение: {e}");
        std::process::exit(1);
    }
}
