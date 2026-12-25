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

/// Разрешает ли система уведомления программы: `false` — запрещены («Системные уведомления» предупреждают об этом,
/// замечание 640), `None` — ещё не спрашивали или система об этом не сообщает (Windows).
#[tauri::command]
pub async fn os_notify_allowed() -> Option<bool> {
    #[cfg(target_os = "macos")]
    return mac::allowed().await;
    #[cfg(not(target_os = "macos"))]
    None
}

#[cfg(target_os = "macos")]
mod mac {
    use std::{ptr::NonNull, sync::Mutex, time::Duration};

    use block2::RcBlock;
    use objc2_foundation::NSBundle;
    use objc2_user_notifications::{UNAuthorizationStatus, UNNotificationSettings, UNUserNotificationCenter};
    use tokio::sync::oneshot::{Receiver, channel};

    pub async fn allowed() -> Option<bool> {
        let answer = ask()?;
        tokio::time::timeout(Duration::from_secs(3), answer).await.ok()?.ok()?
    }

    fn ask() -> Option<Receiver<Option<bool>>> {
        // Без пакета программы (запуск из терминала) центр уведомлений завершает программу.
        NSBundle::mainBundle().bundleIdentifier()?;
        let (tx, rx) = channel();
        let tx = Mutex::new(Some(tx));
        let done = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
            // SAFETY: система передаёт действующий объект на время вызова.
            let status = unsafe { settings.as_ref() }.authorizationStatus();
            let allowed = match status {
                UNAuthorizationStatus::NotDetermined => None,
                UNAuthorizationStatus::Denied => Some(false),
                _ => Some(true),
            };
            if let Some(tx) = tx.lock().ok().and_then(|mut t| t.take()) {
                let _ = tx.send(allowed);
            }
        });
        UNUserNotificationCenter::currentNotificationCenter().getNotificationSettingsWithCompletionHandler(&done);
        Some(rx)
    }
}
