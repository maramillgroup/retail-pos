// Окно приложения ПК. Интерфейс — apps/desktop/ui (TypeScript + React, ADR-0003);
// логика учёта в окне не выполняется: всё через API сервера (В0), офлайн-касса — с вехи В2.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{AppHandle, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

/// Печать окна средствами системы: в WKWebView (macOS) `window.print()` из страницы окно печати не открывает.
#[tauri::command]
fn print_page(window: WebviewWindow) -> Result<(), String> {
    window.print().map_err(|e| e.to_string())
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
        .invoke_handler(tauri::generate_handler![print_page, save_file])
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
