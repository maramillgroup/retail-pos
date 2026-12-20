//! Системное уведомление Windows / macOS (ADR-0046 п. 7): показывается, только когда программа свёрнута или скрыта —
//! в открытом окне есть строка уведомления. Текст приходит с сервера, без персональных данных покупателей.

use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;

#[tauri::command]
pub fn os_notify(app: AppHandle, title: String, body: String) -> bool {
    let hidden = app
        .get_webview_window("main")
        .is_none_or(|w| w.is_minimized().unwrap_or(false) || !w.is_visible().unwrap_or(true));
    if !hidden {
        return false;
    }
    app.notification().builder().title(title).body(body).show().is_ok()
}
