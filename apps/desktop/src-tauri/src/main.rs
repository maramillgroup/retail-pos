// Окно приложения ПК. Интерфейс — apps/desktop/ui (TypeScript + React, ADR-0003);
// логика учёта в окне не выполняется: всё через API сервера (В0), офлайн-касса — с вехи В2.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod app_icon;
mod app_window;
mod journal;
mod local_server;
mod os_notify;
mod printing;
mod secret;
mod share;
mod update;

use tauri::{AppHandle, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

/// Строка в журнал самопроверки (stderr); без `RETAIL_SELFTEST` ничего не делает.
#[tauri::command]
fn selftest_log(msg: String) {
    if std::env::var("RETAIL_SELFTEST").is_ok() {
        eprintln!("[самопроверка] {msg}");
    }
}

/// «Сохранить как»: окно системы и запись файла (шаблон Excel, выгрузки). В WKWebView ссылка `blob:` с `download`
/// файл не сохраняет. Возвращает `false`, если сохранение отменили.
#[tauri::command]
async fn save_file(app: AppHandle, name: String, data: Vec<u8>) -> Result<bool, String> {
    // Тип файла — в окне сохранения, а расширение остаётся в имени, даже если его стёрли (замечание 57 к b1.2).
    let ext = std::path::Path::new(&name)
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_owned);
    let mut dialog = app.dialog().file().set_file_name(&name);
    if let Some(ext) = &ext {
        dialog = dialog.add_filter(ext.to_uppercase(), &[ext.as_str()]);
    }
    let Some(path) = dialog.blocking_save_file() else {
        return Ok(false);
    };
    let mut path = path.into_path().map_err(|e| e.to_string())?;
    if let Some(ext) = &ext
        && path.extension().is_none()
    {
        path.set_extension(ext);
    }
    std::fs::write(&path, data).map_err(|e| e.to_string())?;
    Ok(true)
}

/// Содержимое файла телом вызова.
fn body(request: &tauri::ipc::Request<'_>) -> Result<Vec<u8>, String> {
    match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => Ok(b.clone()),
        // Без своего протокола окна содержимое приходит списком чисел.
        tauri::ipc::InvokeBody::Json(v) => serde_json::from_value(v.clone()).map_err(|e| e.to_string()),
    }
}

/// «Сохранить как» для больших файлов (резервная копия, выгрузка): содержимое — телом вызова, имя — в заголовке
/// (ADR-0068).
#[tauri::command]
async fn save_bytes(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<bool, String> {
    let name = request
        .headers()
        .get("x-file-name")
        .and_then(|v| v.to_str().ok())
        .map(|v| percent_encoding::percent_decode_str(v).decode_utf8_lossy().into_owned())
        .ok_or("x-file-name")?;
    let data = body(&request)?;
    save_file(app, name, data).await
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
    // Системное уведомление из свёрнутого окна и ход часов в нём (замечание 826; infra/macos/check-notify.sh,
    // infra/desktop/check-notify-windows.ps1).
    if case == "notify" {
        return Some(include_str!("selftest_notify.js").to_owned());
    }
    // То же, когда окно открыто, а работают в другой программе (замечание 1202).
    if case == "notify-behind" {
        return Some(include_str!("selftest_notify_behind.js").to_owned());
    }
    if case.starts_with("icon") {
        let clear = if case == "icon-clear" { "true" } else { "false" };
        return Some(include_str!("selftest_icon.js").replace("__CLEAR__", clear));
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
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.menu(app_window::russian_menu);
    let result = builder
        // Первым: вторая копия программы закрывается, не дойдя до сервера ПК, а открытое окно выходит вперёд
        // (замечание 813).
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            app_window::bring_to_front(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(local_server::LocalServer::default())
        .manage(update::Found::default())
        .on_menu_event(|app, event| app_window::menu_event(app, event.id().as_ref()))
        .invoke_handler(tauri::generate_handler![
            journal::log_read,
            journal::log_write,
            journal::open_support_chat,
            journal::open_whatsapp,
            app_window::support_menu,
            app_window::window_title,
            app_icon::app_icon,
            secret::device_token_get,
            secret::device_token_set,
            printing::printers,
            printing::print_page,
            printing::save_pdf,
            save_file,
            save_bytes,
            local_server::local_api,
            local_server::local_retry,
            os_notify::os_notify,
            os_notify::os_notify_allowed,
            os_notify::os_notify_delivered,
            share::share_pdf,
            share::share_file,
            update::update_check,
            update::update_state,
            update::update_page,
            update::update_download,
            update::update_install,
            selftest_log
        ])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            os_notify::mac::init(app.handle());
            // На macOS уведомления показывает сама программа (замечание 826).
            #[cfg(not(target_os = "macos"))]
            app.handle().plugin(tauri_plugin_notification::init())?;
            // Главное окно — по его настройкам из tauri.conf.json (там create: false), чтобы подключить самопроверку.
            if let Some(config) = app.config().app.windows.first() {
                // Фон окна до первой отрисовки — фон программы, а не белый (замечание 189); экран загрузки — в index.html.
                let mut builder = WebviewWindowBuilder::from_config(app.handle(), config)?
                    .background_color(tauri::window::Color(0xf4, 0xf2, 0xed, 0xff));
                if let Some(script) = selftest_script() {
                    builder = builder.initialization_script(&script);
                }
                let window = builder.build()?;
                app_window::restore_title(&window);
                app_icon::restore(&window);
                app_window::restore(&window);
                keep_on_screen(&window);
                app_window::fit_to_screen(&window);
                app_window::restore_state(&window);
                app_window::remember(&window);
                if std::env::var("RETAIL_SELFTEST").is_ok_and(|c| c == "notify") {
                    std::thread::spawn(move || {
                        std::thread::sleep(std::time::Duration::from_secs(4));
                        let _ = window.minimize();
                    });
                }
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .map(|app| {
            local_server::start(app.handle());
            update::selftest(app.handle());
            app.run(|handle, event| {
                if let tauri::RunEvent::Exit = event {
                    // «Одна копия» к этому времени уже снята (плагин 2.4 делает это до вызова): база останавливается
                    // несколько секунд, окна нет, и программа, открытая в это время, запускается и ждёт базу.
                    local_server::stop(handle);
                }
            });
        });
    if let Err(e) = result {
        eprintln!("не удалось запустить приложение: {e}");
        std::process::exit(1);
    }
}
